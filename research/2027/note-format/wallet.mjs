// SPDX-License-Identifier: GPL-3.0-or-later
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { H, check, commitment, pre } from './field.mjs'
import {
  operations,
  spends,
  row,
  ref,
  digest,
  unique,
  same,
  consent,
  hex,
  depositId,
} from './public.mjs'
import { read, none } from './envelope.mjs'
import { identity, bounds } from './identity.mjs'
import { opening } from './prove.mjs'
import { reconcile } from './history.mjs'

export async function recover(phrase, log) {
  const found = []
  for (let i = 0; i <= bounds.owner; i++) {
    const candidate = await identity(phrase, i)
    const records = log.filter((e) => e.kind === 'key' && e.owner === candidate.owner)
    if (!records.length) continue
    const w = await identity(phrase, i, records.length - 1)
    const last = records.at(-1)
    check(
      Object.entries(w.registration).every(([k, v]) => last[k] === v),
      'key digest'
    )
    found.push(w)
  }
  check(found.length > 0, 'search limit reached')
  return found
}
const unusable = ['note opening', 'noncanonical field', 'length', 'version']
// One envelope never stops a scan. Those the owner can't use are listed in `aside`.
export async function scan(w, log, aside = []) {
  const notes = []
  for (const e of operations(log)) {
    for (const [i, out] of e.outputs.entries()) {
      const role = e.kind === 'deposit' ? 'deposit' : 'transfer'
      try {
        notes.push(await read(e.data.wires[i], w, role, i, out.cm))
      } catch (err) {
        if (unusable.includes(err.message)) aside.push({ at: row(e), slot: i, reason: err.message })
        else if (err.message !== 'authentication') throw err
      }
    }
  }
  return notes
}
// Whether the history a note claims matches the log. A note can be spent without it, not proven.
export function verified(log, n) {
  const deposits = log.filter((x) => x.kind === 'deposit' && depositId(x.data.cm) === n.id)
  if (deposits.length !== 1 || n.id !== depositId(H(n.origin, n.label))) return false
  const [dep] = deposits
  if (dep.data.cm === commitment(n) && (pre(n) !== n.origin || n.parent !== 0n)) return false
  if (same(n.source, none)) return true
  const sources = log.filter((x) => x.kind === 'receipt' && same(ref(x), n.source))
  return (
    sources.length === 1 &&
    sources[0].height < dep.height &&
    sources[0].to === dep.credit.from &&
    sources[0].token === n.token &&
    sources[0].amount === dep.credit.amount
  )
}
export function summary(w, log, notes) {
  const rows = notes.map((n) => {
    const cm = commitment(n),
      nf = H(w.nk, cm)
    const spent = spends(log).some((e) => e.nf === nf)
    return {
      cm,
      nf,
      spent,
      value: n.value,
      token: n.token,
      label: n.label,
      parent: n.parent,
      id: n.id,
      origin: n.origin,
      source: n.source,
      verified: verified(log, n),
    }
  })
  const balance = rows.reduce((sum, n) => (n.spent ? sum : sum + n.value), 0n)
  return { rows, balance, rotation: w.rotation, noteDigest: digest(notes) }
}
export async function restore(phrase, log, mirror, checkpoint) {
  reconcile(log, mirror, checkpoint)
  const wallets = await recover(phrase, log)
  return Promise.all(
    wallets.map(async (w) => {
      const aside = []
      return { w, notes: await scan(w, log, aside), aside }
    })
  )
}
export const spentBy = (log, w, n) => spends(log).find((e) => e.nf === H(w.nk, commitment(n)))
export async function step(log, w, n) {
  const tx = spentBy(log, w, n)
  check(tx && tx.final, 'unspent')
  return { at: row(tx), zk: tx.zk, opening: await opening(log, w, n) }
}
export function sign(w, body) {
  return {
    body,
    signature: hex(
      secp256k1.sign(consent(body), w.signing, { format: 'recovered', prehash: false })
    ),
  }
}
export async function evidence(log, w, notes, selected, challenge) {
  if (!spentBy(log, w, selected)) throw new Error('unspent')
  if (!verified(log, selected)) return 'unsupported'
  const history = []
  let n = selected
  while (n && history.length < notes.length) {
    const e = spentBy(log, w, n)
    if (!e || e.kind !== 'v2_1x1' || !e.data.gross) return 'unsupported'
    history.unshift(n)
    if (!n.parent) break
    const previous = notes.find((x) => commitment(x) === n.parent)
    if (!previous || spentBy(log, w, previous)?.outputs[0].cm !== commitment(n))
      return 'unsupported'
    n = previous
  }
  const dep = log.find((e) => e.kind === 'deposit' && e.data.cm === commitment(n))
  const source = log.find((e) => e.kind === 'receipt' && same(ref(e), n.source))
  if (!dep || !source || n.parent || selected.id !== depositId(dep.data.cm)) return 'unsupported'
  const steps = []
  for (const input of history) steps.push(await step(log, w, input))
  return sign(w, bodyFor(log, w, selected, dep, source, steps, challenge))
}
export function bodyFor(log, w, selected, dep, source, steps, challenge) {
  const e = spentBy(log, w, selected)
  const claim = {
    withdrawal: row(e),
    source: source ? ref(source) : null,
    sender: source?.from ?? 0n,
    funder: dep.credit.from,
    token: selected.token,
    recipient: e.data.to,
    gross: e.data.gross,
    net: e.data.gross - e.data.fee,
    fee: e.data.fee,
  }
  return {
    owner: w.owner,
    label: selected.label,
    origin: selected.origin,
    id: selected.id,
    deposit: { at: row(dep), zk: dep.zk },
    receipt: source ? row(source) : null,
    steps,
    claim,
    ...challenge,
  }
}
