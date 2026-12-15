// SPDX-License-Identifier: GPL-3.0-or-later
// JavaScript model of the exit without proofs. It is a rule check, not a contract design.
import assert from 'node:assert/strict'
import { H, modulus } from './common.mjs'

const token = 5n
const people = { alice: { owner: 1n, nk: 1001n }, bob: { owner: 11n, nk: 2001n } }
const commitment = (n) => H(H(H(n.owner, n.secret), token, n.value, 0), n.label)
const nullifier = (n) => H(n.nk, commitment(n))
const output = (who, secret, value, label) => ({ ...people[who], secret, value, label })

// What the model keeps in public: commitments (with the value for deposits), spent
// nullifiers and the hash of each owner's nullifying key.
class Vault {
  proofsOff = false
  balance = 0n
  issued = new Map()
  spent = new Set()
  keys = new Map(Object.values(people).map((p) => [p.owner, H(p.nk)]))
  paid = []

  deposit(n) {
    this.balance += n.value
    this.issued.set(commitment(n), n.value)
  }
  // The effect of an accepted proof. The vault never sees the notes themselves.
  transact(spentNullifier, commitments, amountOut) {
    if (this.proofsOff) throw new Error('proofs off')
    if (this.spent.has(spentNullifier)) throw new Error('spent')
    this.spent.add(spentNullifier)
    for (const c of commitments) this.issued.set(c, null)
    this.balance -= amountOut
  }
  exit(n) {
    if (!this.proofsOff) throw new Error('proofs on')
    for (const x of [n.owner, n.nk, n.secret, n.value, n.label]) {
      if (x < 0n || x >= modulus) throw new Error('noncanonical')
    }
    if (n.owner >= 1n << 160n || n.value === 0n || n.value >= 1n << 128n) throw new Error('range')
    if (this.keys.get(n.owner) !== H(n.nk)) throw new Error('key')
    const c = commitment(n)
    if (!this.issued.has(c)) throw new Error('not issued')
    const recorded = this.issued.get(c)
    if (recorded !== null && recorded !== n.value) throw new Error('deposit value')
    if (this.spent.has(nullifier(n))) throw new Error('spent')
    if (this.balance < n.value) throw new Error('short')
    this.spent.add(nullifier(n))
    this.balance -= n.value
    this.paid.push([n.owner, n.value])
  }
}

let checks = 0
const ok = (name, test) => {
  assert(test, name)
  checks++
  console.log('PASS', name)
}
const refuses = (name, reason, fn) => {
  assert.throws(fn, { message: reason })
  checks++
  console.log('PASS', name)
}

// Alice deposits 100 and 7. She sends 60 of the first to Bob and keeps 40 as change.
const vault = new Vault()
const first = output('alice', 11n, 100n, H(1, 12))
const second = output('alice', 14n, 7n, H(2, 15))
const received = output('bob', 21n, 60n, first.label)
const change = output('alice', 13n, 40n, first.label)
vault.deposit(first)
vault.deposit(second)
vault.transact(nullifier(first), [received, change].map(commitment), 0n)

refuses('exit while proofs are on', 'proofs on', () => vault.exit(second))
vault.proofsOff = true
refuses('proof after the switch', 'proofs off', () => vault.transact(5n, [], 0n))
refuses('note already spent with a proof', 'spent', () => vault.exit(first))
refuses('wrong nullifying key', 'key', () => vault.exit({ ...second, nk: 999n }))
refuses('key outside the field', 'noncanonical', () =>
  vault.exit({ ...second, nk: second.nk + modulus })
)
refuses('redirected payout', 'not issued', () => vault.exit({ ...received, ...people.alice }))
refuses('larger value', 'not issued', () => vault.exit({ ...received, value: 61n }))
refuses('other label', 'not issued', () => vault.exit({ ...received, label: second.label }))

// The model takes no sender: whoever submits the opening, the committed owner is paid.
for (const n of [received, change, second]) {
  vault.exit(n)
  const [owner, value] = vault.paid.at(-1)
  ok(`note of ${n.value} paid to its owner`, owner === n.owner && value === n.value)
  refuses(`note of ${n.value} a second time`, 'spent', () => vault.exit(n))
}
ok('every unit accounted for', vault.balance === 0n)

// Known limit: a note forged before the switch can't be told apart from a real one.
const short = new Vault()
const honest = output('alice', 31n, 10n, H(3, 1))
const forged = output('bob', 32n, 10n, H(4, 1))
short.deposit(honest)
short.issued.set(commitment(forged), null)
short.proofsOff = true
short.exit(forged)
refuses('known limit: forged note first, honest note blocked', 'short', () => short.exit(honest))
console.log(checks, 'checks passed')
