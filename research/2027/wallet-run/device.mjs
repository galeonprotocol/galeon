// SPDX-License-Identifier: GPL-3.0-or-later
// One phone. It runs in its own process, keeps nothing on disk and sends out only public data.
// The single exception is the recovery phrase, which its owner writes down once.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { generateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/spanish.js'
import { groth16, wtns } from 'snarkjs'
import * as core from '../../../packages/wallet-core/dist/index.js'
import { work } from '../bls12-381/common.mjs'
import { config, contextOf } from './shared.mjs'

// snarkjs by default. Set RAPIDSNARK to a rapidsnark 0.1.0 prover to prove natively.
const native = process.env.RAPIDSNARK
async function proveNative(wasm, zkey, input) {
  const dir = mkdtempSync(join(tmpdir(), 'galeon-')) // the witness is secret, so it is deleted
  const file = (name) => join(dir, name)
  try {
    await wtns.calculate(input, wasm, file('w'))
    execFileSync(native, [zkey, file('w'), file('proof'), file('public')])
    const read = (name) => JSON.parse(readFileSync(file(name), 'utf8'))
    return { proof: { ...read('proof'), curve: 'bls12381' }, publicSignals: read('public') }
  } finally {
    rmSync(dir, { recursive: true })
  }
}
const prover = {
  async prove(circuit, input) {
    const files = [`${work}${circuit}_js/${circuit}.wasm`, `${work}${circuit}.groth16.zkey`]
    const start = performance.now()
    const result = native
      ? await proveNative(...files, input)
      : await groth16.fullProve(input, ...files)
    return { ...result, ms: Math.round(performance.now() - start) }
  },
}
let keys

const ownNotes = async (log) => {
  const { found } = await core.scan(keys, log)
  return core.summarize(keys, log, found)
}
const unspent = async (log) => (await ownNotes(log)).rows.filter((r) => !r.spent)
const ownPub = { pub: () => keys.registration.pub }

const actions = {
  /** First use: creates the phrase and the registration. */
  async create() {
    const phrase = generateMnemonic(wordlist)
    keys = await core.deriveKeys(phrase, config)
    return { phrase, registration: keys.registration }
  },
  /** New phone: the phrase and two public sources are all it gets. */
  async restore({ phrase, log, mirror, checkpoint }) {
    const [wallet] = await core.restore({
      phrase,
      config,
      primary: new core.MemoryEventSource(log),
      secondary: new core.MemoryEventSource(mirror),
      from: log[0].height,
      to: log.at(-1).height,
      checkpoint,
    })
    keys = wallet.keys
    return this.state({ log })
  },
  async state({ log }) {
    const { rows, balance, noteDigest } = await ownNotes(log)
    return { notes: rows.length, unspent: rows.filter((r) => !r.spent).length, balance, noteDigest }
  },
  async deposit({ value, counter, aspPub }) {
    const plan = core.planDeposit(keys, value, counter)
    const at = { slot: 0, commitment: plan.commitment }
    const envelopes = [
      await core.seal(config, plan.note, { ...at, role: 'deposit', pub: ownPub.pub() }),
    ]
    const aspEnvelope = await core.seal(config, core.aspPayload(plan), {
      ...at,
      role: 'asp',
      pub: aspPub,
    })
    const call = { funder: keys.owner, token: config.token, value }
    const context = contextOf({ ...call, envelopes, aspEnvelope })
    const proof = await core.proveRequest(prover, core.depositInputs(plan, context))
    return { circuit: 'deposit', call: { ...call, envelopes, aspEnvelope }, proof }
  },
  /** Pays `amount` out of the smallest note that covers it. The rest comes back as change. */
  async withdraw({ log, amount, destination }) {
    const row = (await unspent(log))
      .filter((r) => r.note.value >= amount)
      .sort((a, b) => Number(a.note.value - b.note.value))[0]
    if (!row) throw new Error('no note covers the amount')
    const payout = { owner: keys.owner, value: row.note.value - amount }
    const [change] = core.planOutputs(keys, row.note, [payout])
    const target = { role: 'transfer', slot: 0, commitment: core.commitment(change) }
    const envelopes = [await core.seal(config, change, { ...target, pub: ownPub.pub() })]
    const call = { destination, amountOut: amount }
    const context = contextOf({ ...call, envelopes })
    const request = core.transactInputs(keys, log, row.note, change, context)
    const proof = await core.proveRequest(prover, request)
    return { circuit: 'transact_1x1', call: { ...call, envelopes }, proof }
  },
  /** Public exit of the largest note, straight to its owner. */
  async exit({ log }) {
    const [row] = (await unspent(log)).sort((a, b) => Number(b.note.value - a.note.value))
    const proof = await core.proveRequest(prover, core.ragequitInputs(keys, log, row.note))
    return { circuit: 'ragequit', call: {}, proof }
  },
}

process.on('message', async ({ action, input }) => {
  try {
    process.send({ result: await actions[action](input) })
  } catch (err) {
    process.send({ error: err.message })
  }
})
