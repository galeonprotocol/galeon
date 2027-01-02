# @galeon/stealth

TypeScript library for ERC-5564 scheme 1 stealth addresses (secp256k1 with view
tags). Spending and viewing keys come from a BIP-39 seed, so a wallet can be
restored from its seed phrase alone.

The functions match the
[ScopeLift reference SDK](https://github.com/ScopeLift/stealth-address-sdk) on
the 200 vectors in `test-vectors/erc5564-scheme1.json`. The library has not been
audited.

No app uses it yet, and it depends on no other Galeon package.

## Setup

The package is private to this repository and isn't on npm. From the root, with
Node 26 and pnpm 12:

```bash
pnpm install --frozen-lockfile
pnpm --filter @galeon/stealth build
```

To use it from another workspace, add `"@galeon/stealth": "workspace:*"` to that
workspace's `dependencies`.

## Quick start

```typescript
import {
  deriveErc5564StealthPrivateKey,
  deriveStealthKeysFromMnemonic,
  formatStealthMetaAddress,
  generateErc5564StealthAddress,
  scanErc5564Announcements,
} from '@galeon/stealth'

// 1. Recipient: derive stealth keys from the wallet's seed phrase
const keys = deriveStealthKeysFromMnemonic(mnemonic)
const recipientMetaAddress = formatStealthMetaAddress(
  keys.spendingPublicKey,
  keys.viewingPublicKey,
  8453 // Base
) // st:base:0x...

// 2. Payer: generate a one-time stealth address
const { stealthAddress, ephemeralPublicKey, viewTag } = generateErc5564StealthAddress(
  recipientMetaAddress,
  8453
)
// Send funds to stealthAddress, announce ephemeralPublicKey with viewTag as metadata[0]

// 3. Recipient: scan announcements, without the spending private key
const payments = scanErc5564Announcements(
  announcements,
  keys.spendingPublicKey,
  keys.viewingPrivateKey
)

// 4. Recipient: derive the private key of a payment when spending it
for (const payment of payments) {
  const { stealthPrivateKey } = deriveErc5564StealthPrivateKey(
    payment.ephemeralPubKey,
    keys.spendingPrivateKey,
    keys.viewingPrivateKey
  )
}
```

## Networks

A meta-address starts with its network's short name, as registered in
[ethereum-lists/chains](https://github.com/ethereum-lists/chains/tree/master/_data/chains).
Formatting, parsing and paying take the chain ID, and accept only that
network's prefix. Any other chain ID is rejected. There is no default.

| Network      | Chain ID | Meta-address starts with |
| ------------ | -------- | ------------------------ |
| Base         | 8453     | `st:base:0x`             |
| Base Sepolia | 84532    | `st:basesep:0x`          |

The same keys serve both networks. `src/chains.ts` holds the list.

## Seed-based keys

Spending and viewing keys are BIP-32 children of the BIP-39 seed:

```
spending: m/5564'/60'/{account}'/0'
viewing:  m/5564'/60'/{account}'/1'
```

- `5564'` is the purpose, after ERC-5564. It keeps these keys apart from the
  wallet's BIP-44 accounts (`m/44'/60'/...`) on the same seed.
- `60'` is the SLIP-44 coin type for Ethereum, used for every EVM chain.
- `{account}` is an integer from 0 to 2^31 - 1, for separate identities.
- Every level is hardened, so a leaked viewing key or public key reveals
  nothing about the spending key or other accounts.

This path is a proposal. It is not final until the maintainers have reviewed
it, and wallets should not ship with it before then.

```typescript
import { deriveStealthKeysFromMnemonic, deriveStealthKeysFromSeed } from '@galeon/stealth'

const keys = deriveStealthKeysFromMnemonic(mnemonic, passphrase, { account: 0 })
const same = deriveStealthKeysFromSeed(bip39Seed, { account: 0 })
```

A wallet restored from the same phrase and passphrase derives the same keys.
`stealthKeyPaths(account)` returns the two paths.

Phrases can be in English or Spanish. Words must be typed as they are in the
word list, in lower case and with accents: `abaco` and `Ábaco` are rejected for
`ábaco`. Other BIP-39 languages are rejected.

`deriveStealthKeysFromMnemonic` clears the seed, and both functions clear the
private keys of the BIP-32 nodes they derive on the way. This shortens how long
secrets stay in memory but doesn't remove every copy: the phrase is a string,
chain codes remain, and `@scure/bip32` keeps temporary buffers. The caller clears the seed
it passes to `deriveStealthKeysFromSeed` and the keys it gets back.

## API

### Keys and meta-addresses

| Function                                                                 | Returns                                                                                    |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `deriveStealthKeysFromMnemonic(mnemonic, passphrase?, { account })`      | `StealthKeys`. Throws unless the phrase is valid BIP-39 in English or Spanish.             |
| `deriveStealthKeysFromSeed(seed, { account })`                           | `StealthKeys` from a 16 to 64-byte seed.                                                   |
| `stealthKeyPaths(account?)`                                              | The spending and viewing BIP-32 paths.                                                     |
| `parseStealthMetaAddress(metaAddress, chainId)`                          | The two compressed public keys. Throws on another network's prefix or a key off the curve. |
| `formatStealthMetaAddress(spendingPublicKey, viewingPublicKey, chainId)` | `st:<shortName>:0x<spending:33><viewing:33>`                                               |

### Payments and scanning

| Function                                                                                    | Returns                                                                 |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `generateErc5564StealthAddress(metaAddress, chainId)`                                       | Stealth address, 33-byte ephemeral public key and view tag.             |
| `generateErc5564StealthAddressDeterministic(metaAddress, ephemeralPrivateKey, chainId)`     | The same with a given ephemeral key, for tests and reproducible output. |
| `computeErc5564ViewTag(ephemeralPublicKey, viewingPrivateKey)`                              | The view tag, the first byte of the hashed shared secret.               |
| `computeErc5564StealthAddress(ephemeralPublicKey, spendingPublicKey, viewingPrivateKey)`    | The stealth address, without the spending private key.                  |
| `deriveErc5564StealthPrivateKey(ephemeralPublicKey, spendingPrivateKey, viewingPrivateKey)` | The stealth address and its private key.                                |
| `scanErc5564Announcements(announcements, spendingPublicKey, viewingPrivateKey)`             | The `ScannedPayment`s that belong to these keys.                        |
| `checkErc5564Announcement(announcement, spendingPublicKey, viewingPrivateKey)`              | One `ScannedPayment`, or `null`.                                        |

`SCHEME_ID` is `1`.

Private keys must be 32 bytes in [1, n-1], and every function throws otherwise.
A scan skips announcements that are malformed, carry a point off the curve,
have the wrong view tag or a different address, so one bad announcement cannot
stop it. A `ScannedPayment` carries the announcement's metadata unparsed, with
the view tag in byte 0, and the ephemeral public key needed to spend it. It
never carries a private key. A device with the viewing private key and the
spending public key can find every payment but spend none.

**Never export or share the private key of a single payment.** Anyone who holds
it together with the viewing private key can compute the spending private key and
spend every payment. This follows from ERC-5564, and hardened paths don't
prevent it.

## How it works

1. The payer picks a random ephemeral key pair `(r, R = r*G)`.
2. Shared secret `S = r * V`, where `V` is the viewing public key.
3. `h = keccak256(S)`, with `S` as the 33-byte compressed point.
4. Stealth public key `P = K + h*G`, where `K` is the spending public key.
5. Address `keccak256(P)[12:]`, view tag `h[0]`.

The recipient computes `S = v * R` and the stealth private key
`(k + h) mod n`.

Dependencies: `@noble/curves` (secp256k1), `@noble/hashes` (keccak256) and
`@scure/bip39`, `@scure/bip32` (seed phrase and BIP-32 derivation).

## Testing

```bash
pnpm --filter @galeon/stealth test
pnpm --filter @galeon/stealth test:coverage
```

`src/erc5564.test.ts` checks the functions against 200 vectors from the
ScopeLift reference SDK. The other suites cover seed derivation, invalid keys
and points, malformed meta-addresses, view-tag mismatches and scan false
positives, with property-based tests (fast-check).

The command below regenerates the vectors. Inputs are deterministic, so the file
only changes if the SDK's output does. The generator has its own lockfile in
`scripts/vectors`, because the SDK needs an older `@noble` major version.

```bash
pnpm --filter @galeon/stealth vectors:erc5564
```
