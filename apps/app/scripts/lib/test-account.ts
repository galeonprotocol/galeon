// SPDX-License-Identifier: GPL-3.0-or-later
// A test account of the organisation. Its key comes from the environment and never reaches the app.
import { Transaction, addr } from 'micro-eth-signer'
import { Account } from '../../src/chain/account.js'
import { type Transport, hexAddress } from '../../src/chain/rpc.js'

export const testAccount = (key: string, chain: bigint, transport: Transport): Account =>
  new Account({
    ...{ address: BigInt(addr.fromPrivateKey(key)), chain, transport },
    sign(call, to) {
      const unsigned = { ...call, to: addr.addChecksum(hexAddress(to)), value: 0n, chainId: chain }
      const signed = Transaction.prepare(unsigned).signBy(key)
      return { raw: signed.toHex(), tx: signed.hash }
    },
  })
