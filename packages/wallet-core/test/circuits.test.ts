// SPDX-License-Identifier: GPL-3.0-or-later
import { LeanIMT } from '@zk-kit/lean-imt'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  type CircuitInput,
  type CircuitName,
  type CircuitRequest,
  type Note,
  type Prover,
  type Signal,
  type WalletEvent,
  H,
  MODULUS,
  NOTE_TAG,
  deriveKeys,
  depositInputs,
  planDeposit,
  planOutputs,
  proveRequest,
  ragequitInputs,
  transactInputs,
} from '../src/index.js'
import { CONFIG, PHRASE, type Scenario, scenario } from './fixture.js'
import { rejection } from './helpers.js'

let s: Scenario
let log: WalletEvent[]
let change: Note

beforeAll(async () => {
  s = await scenario()
  log = s.chain.log
  change = s.original[3]
})

const num = (x: CircuitInput[string]): bigint => BigInt(x as Signal)
const list = (x: CircuitInput[string]): bigint[] => (x as Signal[]).map(BigInt)
const grid = (x: CircuitInput[string]): bigint[] => (x as Signal[][])[0].map(BigInt)

/** Checks a membership path the way the circuits' LeanIMT root check does. */
function member(root: bigint, leaf: bigint, index: bigint, depth: bigint, siblings: bigint[]) {
  const proof = { root, leaf, index: Number(index), siblings: siblings.slice(0, Number(depth)) }
  expect(siblings.slice(Number(depth)).every((x) => x === 0n)).toBe(true)
  return LeanIMT.verifyProof(proof, (a: bigint, b: bigint) => H(a, b))
}

function authority(i: CircuitInput): bigint {
  const leaf = H(
    num(i.ownerAddress),
    H(num(i.privateNullifyingKey)),
    H(0n, num(i.privateRevocableKey))
  )
  const ok = member(
    num(i.keystoreRoot),
    leaf,
    num(i.keystoreLeafIndex),
    num(i.keystoreTreeDepth),
    list(i.keystoreSiblings)
  )
  expect(ok).toBe(true)
  return num(i.privateNullifyingKey)
}

describe('deposit inputs', () => {
  it('produce the commitment, token, value and context signals', async () => {
    const w = await deriveKeys(PHRASE, CONFIG)
    const plan = planDeposit(w, 1_000_000n, 5n)
    const { input, publicSignals } = depositInputs(plan, 9n)
    const pre = H(num(input.noteAddressHash), num(input.tokenId), num(input.value), 0n)
    const cm = H(pre, H(pre, num(input.depositSecret)))
    expect(publicSignals).toEqual([cm, CONFIG.token, 1_000_000n, 9n])
    expect(cm).toBe(plan.commitment)
  })

  it('reject a zero or noncanonical context and an empty deposit', async () => {
    const w = await deriveKeys(PHRASE, CONFIG)
    const plan = planDeposit(w, 1n, 0n)
    expect(await rejection(() => depositInputs(plan, 0n))).toBe('zero context')
    expect(await rejection(() => depositInputs(plan, MODULUS))).toBe('noncanonical field')
    const empty = planDeposit(w, 0n, 0n)
    expect(await rejection(() => depositInputs(empty, 1n))).toBe('deposit intent')
  })
})

describe('transact_1x1 inputs', () => {
  it('open the restored change and its trees as the circuit checks them', () => {
    const w = s.rotated
    const [out] = planOutputs(w, change, [{ owner: w.owner, value: 100_000n }])
    const { input: i, publicSignals } = transactInputs(w, log, change, out, 77n)
    const nk = authority(i)
    const pre = H(H(w.owner, list(i.noteSecret)[0]), num(i.tokenId), list(i.value)[0], 0n)
    const cm = H(pre, list(i.label)[0])
    const leaf = H(NOTE_TAG, cm, list(i.timestamp)[0])
    const s0 = (k: string) => list(i[k])[0]
    expect(
      member(
        num(i.stateRoot),
        leaf,
        s0('stateLeafIndex'),
        s0('stateTreeDepth'),
        grid(i.stateSiblings)
      )
    ).toBe(true)
    const asp = [s0('associationSetLeafIndex'), s0('associationSetTreeDepth')] as const
    expect(
      member(num(i.associationSetRoot), H(list(i.label)[0]), ...asp, grid(i.associationSetSiblings))
    ).toBe(true)
    const outCm = H(
      H(list(i.outputNoteAddressHash)[0], num(i.tokenId), list(i.outputValue)[0], 0n),
      list(i.outputLabel)[0]
    )
    expect(publicSignals).toEqual([
      H(nk, cm),
      outCm,
      num(i.stateRoot),
      num(i.keystoreRoot),
      num(i.associationSetRoot),
      300_000n,
      CONFIG.token,
      77n,
    ])
    expect(list(i.value)[0] - list(i.outputValue)[0]).toBe(num(i.amountOut))
  })

  it('put no token out when nothing is paid out', () => {
    const w = s.rotated
    const [out] = planOutputs(w, change, [{ owner: w.owner, value: change.value }])
    const { publicSignals } = transactInputs(w, log, change, out, 1n)
    expect(publicSignals.slice(5, 7)).toEqual([0n, 0n])
  })

  it('reject notes the wallet cannot spend', async () => {
    const w = s.rotated
    const [out] = planOutputs(w, change, [{ owner: w.owner, value: 1n }])
    const other = s.others[1]
    expect(await rejection(() => transactInputs(other, log, change, out, 1n))).toBe('input owner')
    expect(await rejection(() => transactInputs(w, log, change, { ...out, label: 1n }, 1n))).toBe(
      'output note'
    )
    const big = { ...out, value: change.value + 1n }
    expect(await rejection(() => transactInputs(w, log, change, big, 1n))).toBe('value')
    const unknown = { ...change, secret: 1n }
    expect(await rejection(() => transactInputs(w, log, unknown, out, 1n))).toBe('input leaf')
    expect(await rejection(() => transactInputs(w, log, change, out, 0n))).toBe('zero context')
  })

  it('reject a key that is not in the keystore', async () => {
    const [out] = planOutputs(s.rotated, change, [{ owner: s.rotated.owner, value: 1n }])
    const retired = await deriveKeys(PHRASE, CONFIG)
    expect(await rejection(() => transactInputs(retired, log, change, out, 1n))).toBe(
      'missing leaf'
    )
  })

  it('reject a label outside the association set', async () => {
    const w = s.rotated
    const notAdmitted = log.filter((e) => e.kind !== 'admit')
    const [out] = planOutputs(w, change, [{ owner: w.owner, value: 1n }])
    expect(await rejection(() => transactInputs(w, notAdmitted, change, out, 1n))).toBe(
      'missing leaf'
    )
  })
})

describe('ragequit inputs', () => {
  it('reveal the opening and nullifier of the note', () => {
    const w = s.rotated
    const { input: i, publicSignals } = ragequitInputs(w, log, change)
    const nk = authority(i)
    const pre = H(H(num(i.ownerAddress), num(i.noteSecret)), num(i.tokenId), num(i.value), 0n)
    const cm = H(pre, num(i.label))
    expect(num(i.metadata)).toBe(0n)
    expect(publicSignals).toEqual([
      H(nk, cm),
      cm,
      num(i.keystoreRoot),
      w.owner,
      change.value,
      CONFIG.token,
      change.label,
    ])
  })
})

class FixedProver implements Prover {
  calls: CircuitName[] = []
  constructor(private readonly signals: readonly string[]) {}
  async prove(circuit: CircuitName) {
    this.calls.push(circuit)
    return { proof: { kind: 'none' }, publicSignals: this.signals }
  }
}

describe('prover interface', () => {
  let req: CircuitRequest
  beforeAll(() => {
    req = ragequitInputs(s.rotated, log, change)
  })

  it('accepts a proof with the expected public signals', async () => {
    const prover = new FixedProver(req.publicSignals.map(String))
    const proof = await proveRequest(prover, req)
    expect(prover.calls).toEqual(['ragequit'])
    expect(proof.publicSignals).toHaveLength(7)
  })

  it('rejects a proof with other or missing public signals', async () => {
    const wrong = req.publicSignals.map(String)
    wrong[0] = '1'
    for (const signals of [wrong, wrong.slice(1), []]) {
      expect(await rejection(() => proveRequest(new FixedProver(signals), req))).toBe(
        'public signals'
      )
    }
  })
})
