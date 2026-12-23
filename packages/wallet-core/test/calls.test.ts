// SPDX-License-Identifier: GPL-3.0-or-later
// Against values from Foundry's `cast`, made by vectors/calls.mjs.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  type DepositTerms,
  type VaultIdentity,
  type WalletEvent,
  type WithdrawTerms,
  MODULUS,
  deliveredHash,
  depositContext,
  deriveKeys,
  registrationSigner,
  signRegistration,
  spentHash,
  withdrawContext,
} from '../src/index.js'
import { PHRASE } from './fixture.js'
import { rejection } from './helpers.js'

const vectors = JSON.parse(readFileSync(new URL('./vectors/calls.json', import.meta.url), 'utf8'))
const bare = (hex: string) => hex.replace(/^0x/, '')
const ints = <T>(x: Record<string, string>, ...names: string[]) =>
  Object.fromEntries(names.map((n) => [n, BigInt(x[n])])) as T
const vault: VaultIdentity = {
  ...ints<Omit<VaultIdentity, 'configId'>>(vectors.vault, 'chain', 'vault', 'token', 'version'),
  configId: bare(vectors.vault.configId),
}
const d = vectors.deposit.terms
const deposit: DepositTerms = {
  ...ints<Omit<DepositTerms, 'envelope' | 'aspEnvelope'>>(
    d,
    ...['funder', 'commitment', 'value', 'fee', 'feeRecipient', 'deadline']
  ),
  envelope: bare(d.envelope),
  aspEnvelope: bare(d.aspEnvelope),
}
const withdrawTerms = (t: Record<string, string> & { envelopes: string[] }): WithdrawTerms => ({
  ...ints<Omit<WithdrawTerms, 'shape' | 'quoteId' | 'envelopes'>>(
    t,
    ...['destination', 'amountOut', 'fee', 'feeRecipient', 'adapter', 'deadline']
  ),
  shape: t.shape as unknown as [number, number],
  quoteId: bare(t.quoteId),
  envelopes: t.envelopes.map(bare),
})

describe('contexts', () => {
  it('matches the independent values', () => {
    const { nonce, context } = depositContext(vault, deposit)
    expect(nonce).toBe(bare(vectors.deposit.nonce))
    expect(context).toBe(BigInt(vectors.deposit.context))
    for (const { terms, context } of vectors.withdrawals) {
      expect(withdrawContext(vault, withdrawTerms(terms))).toBe(BigInt(context))
    }
  })

  it('changes with every field', () => {
    const [{ terms }] = vectors.withdrawals
    const base = withdrawTerms(terms)
    const zeros = '00'.repeat(314)
    const contexts = [
      withdrawContext(vault, base),
      withdrawContext({ ...vault, chain: 1n }, base),
      withdrawContext({ ...vault, vault: 1n }, base),
      withdrawContext({ ...vault, configId: '11'.repeat(32) }, base),
      withdrawContext(vault, { ...base, destination: 1n }),
      withdrawContext(vault, { ...base, amountOut: 1n }),
      withdrawContext(vault, { ...base, fee: 1n }),
      withdrawContext(vault, { ...base, feeRecipient: 1n }),
      withdrawContext(vault, { ...base, adapter: 1n }),
      withdrawContext(vault, { ...base, quoteId: '11'.repeat(32) }),
      withdrawContext(vault, { ...base, deadline: 1n }),
      withdrawContext(vault, { ...base, envelopes: [zeros] }),
      withdrawContext(vault, { ...base, shape: [2, 1] }),
      depositContext(vault, deposit).context,
      depositContext(vault, { ...deposit, funder: 1n }).context,
      depositContext(vault, { ...deposit, commitment: 1n }).context,
      depositContext(vault, { ...deposit, value: 1n }).context,
      depositContext(vault, { ...deposit, fee: 1n }).context,
      depositContext(vault, { ...deposit, feeRecipient: 1n }).context,
      depositContext(vault, { ...deposit, deadline: 1n }).context,
      depositContext(vault, { ...deposit, envelope: zeros }).context,
      depositContext(vault, { ...deposit, aspEnvelope: zeros }).context,
    ]
    expect(new Set(contexts).size).toBe(contexts.length)
  })

  it('refuses fields the vault would refuse', async () => {
    const base = withdrawTerms(vectors.withdrawals[0].terms)
    const cases: [() => unknown, string][] = [
      [() => withdrawContext(vault, { ...base, destination: 1n << 160n }), 'account'],
      [() => withdrawContext(vault, { ...base, amountOut: 1n << 128n }), 'amount'],
      [() => withdrawContext(vault, { ...base, fee: base.amountOut + 1n }), 'fee'],
      [() => withdrawContext(vault, { ...base, envelopes: [] }), 'envelope count'],
      [() => withdrawContext(vault, { ...base, quoteId: '11' }), 'bytes32'],
      [() => withdrawContext(vault, { ...base, deadline: -1n }), 'integer width'],
      [() => withdrawContext({ ...vault, configId: 'xx' }, base), 'hex'],
      [() => depositContext(vault, { ...deposit, commitment: MODULUS }), 'noncanonical field'],
    ]
    for (const [run, reason] of cases) expect(await rejection(run)).toBe(reason)
  })
})

describe('running hashes', () => {
  it('matches the independent values', () => {
    const { spent, delivered } = vectors
    expect(spentHash(spent.nullifiers.map(BigInt))).toEqual({
      count: 3,
      running: bare(spent.running),
    })
    type Output = { leaf: number; cm: string; envelope: string }
    const log = delivered.outputs.map((o: Output) => ({
      kind: 'deposit',
      outputs: [{ leaf: o.leaf, cm: BigInt(o.cm), time: 0n }],
      envelopes: [bare(o.envelope)],
    })) as WalletEvent[]
    expect(deliveredHash(log)).toEqual({ count: 2, running: bare(delivered.running) })
    expect(spentHash([])).toEqual({ count: 0, running: '00'.repeat(32) })
  })
})

describe('registration', () => {
  const { message: m, signature } = vectors.register
  const terms = ints<{ keystore: bigint; nonce: bigint; deadline: bigint }>(
    m,
    ...['keystore', 'nonce', 'deadline']
  )
  const keys = {
    owner: BigInt(m.owner),
    nkh: BigInt(m.nullifyingKeyHash),
    auth: BigInt(m.authDigest),
    pub: bare(m.viewingKey),
  }

  it('hashes the message as another signer does', () => {
    expect(registrationSigner(vault, keys, terms, signature)).toBe(keys.owner)
    for (const other of [
      registrationSigner(vault, { ...keys, pub: '11'.repeat(32) }, terms, signature),
      registrationSigner(vault, keys, { ...terms, nonce: 1n }, signature),
      registrationSigner({ ...vault, vault: 1n }, keys, terms, signature),
    ]) {
      expect(other).not.toBe(keys.owner)
    }
  })

  it('signs with the owner key of the phrase', async () => {
    for (const index of [0, 1]) {
      const { owner } = await deriveKeys(PHRASE, vault, { index })
      const signed = await signRegistration(PHRASE, vault, terms, { index })
      expect(signed.keys.owner).toBe(owner)
      expect(registrationSigner(vault, signed.keys, terms, signed.signature)).toBe(owner)
    }
  })
})
