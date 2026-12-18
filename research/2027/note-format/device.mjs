// SPDX-License-Identifier: GPL-3.0-or-later
import { deposit, scenario, spend } from './model.mjs'
import { H, check, commitment, modulus } from './field.mjs'
import { same, hex, profile, raw, digest } from './public.mjs'
import { encrypt, open, seal } from './envelope.mjs'
import { snapshot, validateHistory } from './history.mjs'
import { identity, bound, bounds, grantSecret } from './identity.mjs'
import { scan, recover, restore, summary, evidence, step, bodyFor, sign } from './wallet.mjs'

const passed = []
async function rejects(name, reason, fn) {
  try {
    await fn()
  } catch (e) {
    if (e.message !== reason) throw e
    passed.push(name)
    return
  }
  throw new Error('accepted ' + name)
}
async function wireTests(log, w, n) {
  const e = log.find((x) => x.kind === 'deposit')
  const wire = e.data.wires[0],
    cm = e.data.cm
  const decrypt = (bytes, p = profile) => open(bytes, w, 'deposit', 0, cm, p)
  check(same(await decrypt(wire), n), 'recipient round trip')
  const changed = raw(wire)
  changed[90] ^= 1
  await rejects('tampered ciphertext', 'authentication', () => decrypt(hex(changed)))
  for (const key of ['chain', 'vault']) {
    await rejects('wrong ' + key, 'authentication', () =>
      decrypt(wire, { ...profile, [key]: profile[key] + 1n })
    )
  }
  await rejects('unknown version', 'version', () => decrypt('02' + wire.slice(2)))
  await rejects('short envelope', 'length', () => decrypt(wire.slice(2)))
  await rejects('long envelope', 'length', () => decrypt(wire + '00'))
  await rejects('wrong slot', 'authentication', () => open(wire, w, 'deposit', 1, cm))
  await rejects('unregistered viewing key', 'unregistered', () => seal(n, 'deposit', 0, cm, null))
  const mirror = structuredClone(log)
  mirror[e.height - 1].data.wires[0] = hex(changed)
  return mirror
}
// Envelopes any sender could post to this wallet. None may hide its other notes.
async function asideTests(phrase, s, challenge) {
  const log = structuredClone(s.log)
  const w = s.rotated,
    sender = s.others[0]
  const to = (change) => (_, n, role, slot) =>
    encrypt(change(n), role, slot, commitment(n), w.registration.pub)
  const cut =
    (edit) =>
    async (...args) =>
      edit(await to((n) => n)(...args))
  const sends = [
    to((n) => n),
    to((n) => ({ ...n, secret: modulus })),
    cut((wire) => wire.slice(2)),
    cut((wire) => '02' + wire.slice(2)),
    cut((wire) => '01' + '00'.repeat(32) + wire.slice(66)),
  ]
  for (const [i, send] of sends.entries())
    await deposit(log, sender, s.asp, 5000n, i + 1, undefined, send)
  const input = await deposit(log, sender, s.asp, 5000n, sends.length + 1)
  const wrong = to((n) => ({ ...n, id: '11'.repeat(32) }))
  await spend(log, sender, input, [[w, 5000n]], 0n, wrong)
  const [got] = await restore(phrase, log, structuredClone(log), snapshot(log))
  const state = summary(w, log, got.notes)
  const good = summary(w, s.log, s.original)
  check(same(got.notes.slice(0, 4), s.original), 'notes lost')
  check(state.balance === good.balance + 5000n, 'balance')
  check(
    same(
      got.aside.map((x) => x.reason),
      ['note opening', 'noncanonical field', 'length', 'version']
    ),
    'aside reasons'
  )
  passed.push('unusable envelopes set aside, notes and balance restored')
  const unverified = got.notes[4]
  check(
    same(
      state.rows.map((x) => x.verified),
      [true, true, true, true, false]
    ),
    'verified'
  )
  await spend(log, w, unverified, [[w, 0n]], 706n)
  validateHistory(log)
  const proof = await evidence(log, w, got.notes, unverified, challenge)
  check(proof === 'unsupported', 'unverified evidence')
  passed.push('note with a false history spent, but not proven')
}
async function versionTests(phrase, w) {
  const next = await identity(phrase, 0, w.rotation, profile.version + 1n)
  const differ = ['owner', 'nkh', 'pub', 'auth'].every(
    (k) => next.registration[k] !== w.registration[k]
  )
  check(differ && next.secret('SELF', 0) !== w.secret('SELF', 0), 'versions share a key')
  passed.push('a new vault version shares no key with the old one')
  await rejects('value at the field modulus', 'noncanonical field', () => H(modulus))
}
async function limitTests(phrase, w) {
  for (const [name, max] of Object.entries(bounds)) {
    check(bound(name, max) === max, 'bound')
    await rejects(name + ' limit', 'search limit reached', () => bound(name, max + 1))
  }
  const history = [{ kind: 'key', ...(await identity(phrase)).registration }]
  for (let i = 0; i <= bounds.rotation; i++) {
    const last = await identity(phrase, bounds.owner, i)
    history.push({ kind: 'key', ...last.registration })
  }
  const [initial, last] = await recover(phrase, history)
  check(last.rotation === 15 && last.owner !== initial.owner, 'key bounds')
  check(grantSecret(w, 15, 1, 1, 0) === grantSecret(initial, 15, 1, 1, 0), 'determinism')
  passed.push('last owner and rotation recovered, last program rederived')
  await rejects('rotation overrun', 'search limit reached', () =>
    recover(phrase, [...history, history.at(-1)])
  )
  history.at(-1).auth = 0n
  await rejects('wrong auth digest', 'key digest', () => recover(phrase, history))
}
async function grantsCase(s, challenge) {
  const { log, grants, others, sent } = s
  const [ngo, a, b, c, d, forward] = others
  for (const [i, person] of [a, b, c, d, ngo].entries()) {
    const recovered = await scan(person, log)
    check(
      recovered.some((n) => same(n, grants[i])),
      'payroll scan'
    )
  }
  const receivedB = await scan(b, log)
  check(receivedB.length === 2 && receivedB[1].value === 0n, 'zero change')
  passed.push('four payroll outputs, treasury change and zero change decrypted')
  const [received] = await scan(forward, log)
  check(same(received, sent), 'forward delivery')
  const dep = log.filter((x) => x.kind === 'deposit').at(-1)
  const direct = await evidence(log, b, [grants[1]], grants[1], challenge)
  const onward = await evidence(log, forward, [received], received, challenge)
  const make = async (who, n) =>
    sign(who, bodyFor(log, who, n, dep, null, [await step(log, who, n)], challenge))
  return {
    direct,
    onward,
    directPkg: await make(b, grants[1]),
    forwardedPkg: await make(forward, received),
    sibling: await step(log, a, grants[0]),
  }
}
async function packages(log, w, notes, challenge) {
  await rejects('unspent export', 'unspent', () => evidence(log, w, notes, notes[1], challenge))
  const first = await evidence(log, w, notes, notes[0], challenge)
  const second = await evidence(log, w, notes, notes[2], challenge)
  return { first, second, state: summary(w, log, notes), passed }
}
async function before(phrase, challenge) {
  const s = await scenario(phrase)
  const { log, original, rotated: w } = s
  const checkpoint = snapshot(log)
  const mirror = await wireTests(log, w, original[0])
  await versionTests(phrase, w)
  await asideTests(phrase, s, challenge)
  await limitTests(phrase, w)
  await rejects('second-source disagreement', 'envelope mismatch', () =>
    restore(phrase, log, mirror, checkpoint)
  )
  await rejects('missing range', 'incomplete range', () =>
    restore(phrase, log, log.slice(1), checkpoint)
  )
  const bad = structuredClone(checkpoint)
  bad.running = digest('wrong')
  await rejects('spent hash mismatch', 'snapshot mismatch', () => restore(phrase, log, log, bad))
  const results = await packages(log, w, original, challenge)
  const earlier = log.slice(
    0,
    log.findIndex((e) => e.kind === 'key' && e.owner === w.owner && e.auth === w.registration.auth)
  )
  const oldKey = await identity(phrase)
  const historical = await evidence(earlier, oldKey, original.slice(0, 3), original[0], challenge)
  check(
    historical.body.steps[0].opening.publicSignals[2] !==
      results.first.body.steps[0].opening.publicSignals[2],
    'rotation did not change root'
  )
  return { log, checkpoint, ...results, historical, grants: await grantsCase(s, challenge) }
}
async function after(phrase, log, checkpoint, challenge) {
  const [{ w, notes }] = await restore(phrase, log, structuredClone(log), checkpoint)
  const results = await packages(log, w, notes, challenge)
  // Disposable fork of the fixture. Never send this transaction.
  const trial = structuredClone(log)
  await spend(trial, w, notes[3], [[w, 0n]], 705n)
  validateHistory(trial)
  passed.push('new 1x1 proof from restored change')
  return results
}
process.once('message', async ({ phrase, log, checkpoint, challenge }) => {
  try {
    const result = log
      ? await after(phrase, log, checkpoint, challenge)
      : await before(phrase, challenge)
    process.send(result, () => process.exit(0))
  } catch (err) {
    console.error(err.stack)
    process.exit(1)
  }
})
