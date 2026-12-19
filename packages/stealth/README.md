# @galeon/stealth

TypeScript library for ERC-5564 scheme 1 stealth addresses (secp256k1 with view
tags). Spending and viewing keys come from a BIP-39 seed, so a wallet can be
restored from its seed phrase alone.

The functions match the
[ScopeLift reference SDK](https://github.com/ScopeLift/stealth-address-sdk) on
the 200 vectors in `test-vectors/erc5564-scheme1.json`. The library has not been
audited.

## Installation

```bash
pnpm add @galeon/stealth
```

## Quick start

```typescript
import {
  deriveStealthKeysFromMnemonic,
  generateErc5564StealthAddress,
  scanErc5564Announcements,
} from '@galeon/stealth'

// 1. Recipient: derive stealth keys from the wallet's seed phrase
const keys = deriveStealthKeysFromMnemonic(mnemonic)
console.log(keys.stealthMetaAddress) // st:eth:0x...

// 2. Payer: generate a one-time stealth address
const { stealthAddress, ephemeralPublicKey, viewTag } =
  generateErc5564StealthAddress(recipientMetaAddress)
// Send funds to stealthAddress, announce ephemeralPublicKey with viewTag as metadata[0]

// 3. Recipient: scan announcements
const payments = scanErc5564Announcements(
  announcements,
  keys.spendingPrivateKey,
  keys.viewingPrivateKey
)
```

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

## API

### Keys and meta-addresses

| Function                                                            | Returns                                                              |
| ------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `deriveStealthKeysFromMnemonic(mnemonic, passphrase?, { account })` | `StealthKeys`. Throws on an invalid English BIP-39 phrase.           |
| `deriveStealthKeysFromSeed(seed, { account })`                      | `StealthKeys` from a 16 to 64-byte seed.                             |
| `stealthKeyPaths(account?)`                                         | The spending and viewing BIP-32 paths.                               |
| `parseStealthMetaAddress(metaAddress)`                              | The two compressed public keys. Throws unless both are on the curve. |
| `formatStealthMetaAddress(spendingPublicKey, viewingPublicKey)`     | `st:eth:0x<spending:33><viewing:33>`                                 |

### Payments and scanning

| Function                                                                                    | Returns                                                                 |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `generateErc5564StealthAddress(metaAddress)`                                                | Stealth address, 33-byte ephemeral public key and view tag.             |
| `generateErc5564StealthAddressDeterministic(metaAddress, ephemeralPrivateKey)`              | The same with a given ephemeral key, for tests and reproducible output. |
| `computeErc5564ViewTag(ephemeralPublicKey, viewingPrivateKey)`                              | The view tag, the first byte of the hashed shared secret.               |
| `deriveErc5564StealthPrivateKey(ephemeralPublicKey, spendingPrivateKey, viewingPrivateKey)` | The stealth address and its private key.                                |
| `scanErc5564Announcements(announcements, spendingPrivateKey, viewingPrivateKey)`            | The `ScannedPayment`s that belong to these keys.                        |
| `checkErc5564Announcement(announcement, spendingPrivateKey, viewingPrivateKey)`             | One `ScannedPayment`, or `null`.                                        |

`SCHEME_ID` is `1`.

Private keys must be 32 bytes in [1, n-1], and every function throws otherwise.
A scan skips announcements that are malformed, carry a point off the curve,
have the wrong view tag or a different address, so one bad announcement cannot
stop it. A `ScannedPayment` carries the announcement's metadata unparsed, with
the view tag in byte 0.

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
pnpm test
pnpm test:coverage
```

`src/erc5564.test.ts` checks the functions against 200 vectors from the
ScopeLift reference SDK. The other suites cover seed derivation, invalid keys
and points, malformed meta-addresses, view-tag mismatches and scan false
positives, with property-based tests (fast-check).

To regenerate the vectors (deterministic inputs, so the file only changes if
the SDK's output does):

```bash
pnpm vectors:erc5564
```
