// SPDX-License-Identifier: GPL-3.0-or-later
import { Transaction } from 'micro-eth-signer'
import { describe, expect, it } from 'vitest'
import { publicReturnTerms, signOwnerCall } from '../src/index.js'
import { PHRASE } from './fixture.js'
import { rejection } from './helpers.js'
import { byName, notes, ownerKeys, requestOf, signals, vault } from './vector-calls.js'

const CALL = {
  ...{ data: '0x1234', nonce: 7n, gasLimit: 500_000n },
  ...{ maxFeePerGas: 2_000_000_000n, maxPriorityFeePerGas: 1n },
}

describe('the terms of a public return', () => {
  it('are what its proof says, in the shared vectors', async () => {
    const call = byName(signals.calls, 'ragequit')
    const said = Object.fromEntries(signals.order.ragequit.map((n, i) => [n, call.signals[i]]))
    const { nullifier, terms } = publicReturnTerms(await requestOf(call), 9n)
    expect(String(nullifier)).toBe(said.nullifierHash)
    expect(terms).toEqual({
      ...{ commitment: BigInt(said.commitment), keystoreRoot: BigInt(said.keystoreRoot) },
      ...{ owner: BigInt(said.ownerAddress), value: BigInt(said.value) },
      ...{ label: BigInt(said.label), fee: 0n, feeRecipient: 0n, deadline: 9n },
    })
  })

  it('come from no other proof', async () => {
    const request = await requestOf(byName(signals.calls, 'withdraw'))
    expect(await rejection(() => publicReturnTerms(request, 9n))).toBe('circuit')
  })
})

describe('a transaction of the owner', () => {
  it('comes from the owner, goes to the vault and carries no money', async () => {
    for (const { name, index } of notes.owners) {
      const { raw, tx } = signOwnerCall(PHRASE, vault, CALL, { index: Number(index) })
      const read = Transaction.fromHex(raw)
      expect('0x' + read.hash.replace(/^0x/, '')).toBe(tx)
      expect(BigInt(read.recoverSender().address)).toBe((await ownerKeys(name)).owner)
      expect(BigInt(read.raw.to)).toBe(vault.vault)
      expect(read.raw).toMatchObject({ ...CALL, value: 0n, chainId: vault.chain })
    }
  })

  it('is another one for another vault or chain', () => {
    const { raw } = signOwnerCall(PHRASE, vault, CALL)
    for (const change of [{ chain: vault.chain + 1n }, { vault: vault.vault + 1n }]) {
      const other = Transaction.fromHex(signOwnerCall(PHRASE, { ...vault, ...change }, CALL).raw)
      expect(other.recoverSender().address).not.toBe(
        Transaction.fromHex(raw).recoverSender().address
      )
    }
  })
})
