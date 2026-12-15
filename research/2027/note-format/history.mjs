// SPDX-License-Identifier: GPL-3.0-or-later
// Read-only replay of the finalized fixture. Each operation is a single transaction.
import { field, keyLeaf, stateLeaf, leafSet, check } from './field.mjs'
import { keys, leaves, spends, operations, profile as p, same, digest, context } from './public.mjs'
import { header } from './envelope.mjs'

export function trees(log) {
  const admitted = log.filter((e) => e.kind === 'admit').map((e) => e.leaf)
  return {
    ks: leafSet(keys(log).map(keyLeaf)),
    asp: leafSet(admitted),
    state: leafSet(leaves(log).map(stateLeaf)),
  }
}
export function snapshot(log) {
  const { ks, asp, state } = trees(log)
  const spent = spends(log).map((e) => e.nf)
  const roots = [ks, asp, state].map((t) => [t.size, t.root ?? 0n])
  return {
    height: log.at(-1).height,
    roots,
    count: spent.length,
    running: spent.reduce((h, nf) => digest([h, nf]), '00'.repeat(32)),
  }
}
export function reconcile(log, mirror, checkpoint) {
  check(Array.isArray(mirror) && mirror.length === log.length && log.length > 0, 'incomplete range')
  check(same(snapshot(log), checkpoint), 'snapshot mismatch')
  const deliveries = (l) => operations(l).map((e) => [e.data.wires, e.data.asp ?? null])
  check(same(deliveries(log), deliveries(mirror)), 'envelope mismatch')
  validateHistory(log)
}
export function validateHistory(log) {
  const seen = new Set(),
    used = new Set(),
    txs = new Set()
  for (const [i, e] of log.entries()) {
    check(e.final && e.height === p.birthday + i && same(e.profile, p), 'noncanonical event')
    check(!txs.has(e.tx), 'duplicate transaction')
    txs.add(e.tx)
    const prior = log.slice(0, i)
    if (e.kind === 'key') {
      const old = keys(prior).find((k) => k.owner === e.owner)
      check(!old || (old.nkh === e.nkh && old.pub === e.pub), 'key replacement')
    } else if (e.outputs) {
      const signals = expected(e, prior)
      check(
        same(
          signals.map((x) => String(field(x))),
          e.zk.publicSignals
        ),
        'public signals'
      )
      if (e.kind !== 'deposit') {
        check(!used.has(e.nf), 'duplicate attribution')
        used.add(e.nf)
      }
      for (const out of e.outputs) {
        check(!seen.has(out.cm) && out.leaf === seen.size && out.time === e.time, 'leaf order')
        seen.add(out.cm)
      }
    } else check(['receipt', 'admit'].includes(e.kind), 'event kind')
  }
}
function expected(e, prior) {
  const d = e.data,
    cms = e.outputs.map((o) => o.cm)
  const count = { deposit: 1, v2_1x1: 1, v2_1x5: 5 }[e.kind]
  check(count && cms.length === count && d.wires.length === count, 'output count')
  d.wires.forEach(header)
  const ctx = context(e.kind, d)
  if (e.kind === 'deposit') {
    header(d.asp)
    check(d.token === p.token && d.value > 0n && d.cm === cms[0], 'deposit intent')
    check(
      same(e.credit, { from: d.funder, to: p.vault, token: p.token, amount: d.value }),
      'funding'
    )
    return [cms[0], d.token, d.value, ctx]
  }
  const { state, ks, asp } = trees(prior)
  check(d.adapter === p.adapter && d.processor === p.processor && d.feeTo === p.feeTo, 'route')
  check(d.gross >= 0n && d.fee >= 0n && (!d.gross ? d.fee === 0n : d.fee < d.gross), 'fee')
  const payment = { from: p.adapter, to: d.to, token: p.token, amount: d.gross - d.fee }
  const fee = { ...payment, to: d.feeTo, amount: d.fee }
  check(same(e.paid, d.gross ? [payment, fee] : []), 'settlement')
  return [e.nf, ...cms, state.root, ks.root, asp.root, d.gross, d.gross ? p.token : 0n, ctx]
}
