// SPDX-License-Identifier: GPL-3.0-or-later
// A payment from one person to another inside the vault. Nothing is paid out, so the amount, the
// token, the destination and the fee are zero. The app can't make one, but it has to read them.
import {
  Trees,
  type VaultIdentity,
  commitment,
  deriveKeys,
  latestKeys,
  noteIds,
  outputLeaves,
  planOutputs,
  scan,
  seal,
  transactInputs,
  vaultStateOf,
  withdrawContext,
} from '@galeon/wallet-core'
import { expect, it } from 'vitest'
import type { ChainVault } from '../src/chain/chain-vault.js'
import type { Vault, VaultHistory } from '../src/vault/vault.js'
import { WalletSession, newPhrase } from '../src/wallet/wallet-session.js'
import { chainOver } from './double/chain.js'
import { SHOP, USDC, VAULT, prover, verify, world } from './setup.js'

/** Passes the first note of `phrase` on to `owner`, with a real proof. */
async function passOn(
  identity: VaultIdentity,
  { log, time }: VaultHistory,
  phrase: string,
  owner: bigint
) {
  const keys = await deriveKeys(phrase, identity)
  const [note] = (await scan(keys, log)).notes
  const [theirs] = planOutputs(keys, note, [{ owner, value: note.value }])
  const cm = commitment(theirs)
  const pub = latestKeys(log).find((k) => k.owner === owner)!.pub
  const to = { role: 'transfer', slot: 0, commitment: cm, pub } as const
  const envelope = await seal(identity, theirs, to)
  const context = withdrawContext(identity, {
    ...{ shape: [1, 1], destination: 0n, amountOut: 0n, fee: 0n, feeRecipient: 0n, adapter: 0n },
    ...{ quoteId: '00'.repeat(32), deadline: time + 100n, envelopes: [envelope] },
  })
  const request = transactInputs(keys, log, note, theirs, context)
  const proof = await prover.prove(request.circuit, request.input)
  expect(await verify('transact_1x1', proof)).toBe(true)
  expect(proof.publicSignals.slice(5, 7)).toEqual(['0', '0'])
  const { chain, vault, version } = identity
  return {
    ...{ kind: 'transact_1x1' as const, height: log.at(-1)!.height + 1, index: 0, time },
    ...{ tx: 'ab'.repeat(32), blockHash: 'cd'.repeat(32), final: true, chain, vault, version },
    ...{ nullifier: noteIds(keys, note).nullifier, amountOut: 0n, envelopes: [envelope] },
    outputs: [{ cm, time, leaf: outputLeaves(log).length }],
  }
}

/** Opens a wallet that is already registered. */
const reopen = (chain: ChainVault, phrase: string) => {
  const vault: Vault = {
    identity: chain.identity,
    history: () => chain.history(),
    viewingKey: (owner) => chain.viewingKey(owner),
    register: async () => ({ tx: '', height: 0 }),
    ether: (account) => chain.ether(account),
    withdraw: (call) => chain.withdraw(call),
    publicReturn: (call, sign) => chain.publicReturn(call, sign),
  }
  return WalletSession.create(vault, prover, phrase)
}

it('takes the money from one wallet and gives it to the other, who can withdraw it', async () => {
  const { vault, pay } = await world()
  const [first, second] = [newPhrase(), newPhrase()]
  const ana = await WalletSession.create(vault, prover, first)
  const luis = await WalletSession.create(vault, prover, second)
  await pay(ana.owner, 75n * USDC)
  const before = await vault.history()
  const log = [...before.log, await passOn(VAULT, before, first, luis.owner)]
  vault.history = async () => ({ ...before, log, state: vaultStateOf(Trees.of(log), log) })
  const approved = log.flatMap((e) => (e.kind === 'admit' ? [e.leaf] : []))
  const chain = chainOver(vault, () => approved).connect()

  // Nothing was paid out of the vault, but the money left this wallet.
  const hers = await (await reopen(chain, first)).view()
  expect(hers.balance).toBe(0n)
  // No explorer shows where it went, so the receipt can't say that one does.
  expect(hers.activity).toMatchObject([
    { kind: 'sent', amount: 75n * USDC, paidOut: false },
    { kind: 'received', amount: 75n * USDC },
  ])
  const his = await reopen(chain, second)
  const money = 75n * USDC
  expect(await his.view()).toMatchObject({ balance: money, available: money })
  expect((await his.view()).payments).toHaveLength(1)
  expect((await his.view()).activity).toMatchObject([
    { kind: 'received', amount: money, state: 'ready', tx: log.at(-1)!.tx },
  ])
  const [part] = await his.plan('all')
  const { call } = await his.prove(part, SHOP)
  expect(await verify('transact_1x1', call.proof)).toBe(true)
})
