# @galeon/stealth

TypeScript library for EIP-5564 stealth address cryptography.

## Installation

```bash
pnpm add @galeon/stealth
```

## Quick Start

New code derives keys from a BIP-39 seed phrase and uses the ERC-5564 scheme 1
functions, which match the
[ScopeLift reference SDK](https://github.com/ScopeLift/stealth-address-sdk) on
the 200 vectors in `test-vectors/erc5564-scheme1.json`.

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

### Two shared-secret encodings

ERC-5564 scheme 1 hashes the 33-byte compressed ECDH shared point. The Mantle
prototype hashed only its 32-byte x coordinate, so its addresses do not match
other ERC-5564 wallets. Both are kept, with explicit names:

| Use                       | ERC-5564 (new code)                          | Legacy x-only (prototype)                   |
| ------------------------- | -------------------------------------------- | ------------------------------------------- |
| Generate an address       | `generateErc5564StealthAddress`              | `generateLegacyStealthAddress`              |
| Generate with a given key | `generateErc5564StealthAddressDeterministic` | `generateLegacyStealthAddressDeterministic` |
| View tag                  | `computeErc5564ViewTag`                      | `computeLegacyViewTag`                      |
| Stealth private key       | `deriveErc5564StealthPrivateKey`             | `deriveLegacyStealthPrivateKey`             |
| Scan announcements        | `scanErc5564Announcements`                   | `scanLegacyAnnouncements`                   |
| Check one announcement    | `checkErc5564Announcement`                   | `checkLegacyAnnouncement`                   |

The unprefixed names (`generateStealthAddress`, `computeViewTag`,
`deriveStealthPrivateKey`, `scanAnnouncements`, `checkAnnouncement`, ...) are
deprecated aliases of the legacy functions, kept so the prototype apps keep
their behaviour. So are `createStealthClient`, `prepareStealthPayment` and the
signature-based key derivation below.

### Seed-based keys

Spending and viewing keys are BIP-32 children of the BIP-39 seed:

```
spending: m/5564'/60'/{account}'/0'
viewing:  m/5564'/60'/{account}'/1'
```

- `5564'` is the purpose, after ERC-5564. It keeps these keys apart from the
  wallet's BIP-44 accounts (`m/44'/60'/...`) on the same seed.
- `60'` is the SLIP-44 coin type for Ethereum, used for every EVM chain. The
  meta-address prefix (`st:eth:` by default) does not change the keys.
- `{account}` is an integer from 0 to 2^31 - 1, for separate identities.
- Every level is hardened, so a leaked viewing key or public key reveals
  nothing about the spending key or other accounts.

```typescript
import { deriveStealthKeysFromMnemonic, deriveStealthKeysFromSeed } from '@galeon/stealth'

const keys = deriveStealthKeysFromMnemonic(mnemonic, passphrase, { account: 0 })
const same = deriveStealthKeysFromSeed(bip39Seed, { account: 0 })
```

A wallet restored from the same phrase and passphrase derives the same keys.
`stealthKeyPaths(account)` returns the two paths.

### Legacy prototype client

```typescript
import { createStealthClient } from '@galeon/stealth'

// Signature-based keys and the legacy x-only encoding
const client = createStealthClient(5000)
const keys = client.deriveKeys(await wallet.signMessage(DERIVATION_MESSAGE))
const payments = client.scan(announcements, keys.spendingPrivateKey, keys.viewingPrivateKey)
```

## API Reference

### `createStealthClient(chainId, options?)`

Create a chain-specific stealth client with pre-loaded configuration.

```typescript
const client = createStealthClient(5000) // Mantle Mainnet
const client = createStealthClient(5003) // Mantle Sepolia
const client = createStealthClient(5000, { chainPrefix: 'eth' }) // Use st:eth: prefix
```

**Returns:** `StealthClient`

| Property                                       | Type             | Description                |
| ---------------------------------------------- | ---------------- | -------------------------- |
| `chainId`                                      | `number`         | Chain ID                   |
| `chainPrefix`                                  | `'eth' \| 'mnt'` | Meta-address prefix        |
| `config`                                       | `ChainConfig`    | Chain configuration        |
| `contracts`                                    | `object`         | Contract addresses         |
| `schemeId`                                     | `number`         | EIP-5564 scheme (always 1) |
| `deriveKeys(sig)`                              | `function`       | Derive stealth keys        |
| `derivePortKeys(sig, index)`                   | `function`       | Port keys, v1 (by index)   |
| `generateAddress(metaAddr)`                    | `function`       | Generate stealth address   |
| `scan(announcements, spendingKey, viewingKey)` | `function`       | Scan for payments          |

---

### Key Derivation

#### `deriveStealthKeysFromMnemonic(mnemonic, passphrase?, options?)`

Derive stealth keys from a BIP-39 phrase (English wordlist) on the paths in
[Seed-based keys](#seed-based-keys). `options` takes `account` (default 0) and
`chainPrefix` (default `'eth'`). Throws on an invalid phrase.

#### `deriveStealthKeysFromSeed(seed, options?)`

The same from a 16 to 64-byte BIP-39 seed.

#### `deriveStealthKeys(signature, chainPrefix?)`

Legacy: derive stealth keys from a wallet signature using HKDF-SHA256. The
Mantle prototype uses this; new wallets use the seed-based functions.

```typescript
import { deriveStealthKeys } from '@galeon/stealth'

const keys = deriveStealthKeys(signature, 'mnt')
// keys.spendingPrivateKey  - 32 bytes
// keys.spendingPublicKey   - 33 bytes (compressed)
// keys.viewingPrivateKey   - 32 bytes
// keys.viewingPublicKey    - 33 bytes (compressed)
// keys.stealthMetaAddress  - st:mnt:0x...
```

#### `derivePortKeysFromId(masterSignature, portId, chainPrefix?)`

Derive a Port's keys from its full ID (derivation v2): the HKDF salt is the
32-byte keccak256 of the ID, so distinct Port IDs get independent keys. New
Ports use this.

```typescript
import { derivePortKeysFromId } from '@galeon/stealth'

const keys = derivePortKeysFromId(masterSig, onChainPortId) // bytes32 hex
```

#### `resolvePortKeys(masterSignature, portId, stealthMetaAddress, chainPrefix?)`

Find a Port's keys when its meta-address is known (registered on-chain): tries
v2, then v1, and returns `{ keys, version }` for the one whose meta-address
matches, or `null`. Use it wherever keys are re-derived to scan or spend, so
Ports created before v2 keep working.

#### `derivePortKeys(masterSignature, portIndex, chainPrefix?)`

Derivation v1: keys for a numeric Port index. Ports created before v2 used
`portIndexFromId(portId)`, the first four bytes of keccak256 of the ID, as the
index; two IDs can share it and then share keys, so new Ports must not use it.

```typescript
import { derivePortKeys, portIndexFromId } from '@galeon/stealth'

const legacy = derivePortKeys(masterSig, portIndexFromId(portId))
```

#### `parseStealthMetaAddress(metaAddress)`

Parse a stealth meta-address into component public keys.

```typescript
import { parseStealthMetaAddress } from '@galeon/stealth'

const { spendingPublicKey, viewingPublicKey, chainPrefix } = parseStealthMetaAddress('st:mnt:0x...')
```

#### `formatStealthMetaAddress(spendingPubKey, viewingPubKey, chainPrefix?)`

Format public keys into a stealth meta-address.

```typescript
import { formatStealthMetaAddress } from '@galeon/stealth'

const metaAddress = formatStealthMetaAddress(spendingPubKey, viewingPubKey, 'mnt')
// Returns: st:mnt:0x...
```

---

### Address Generation

The functions below use the legacy x-only encoding. Each has an ERC-5564
counterpart with the same parameters, listed in
[Two shared-secret encodings](#two-shared-secret-encodings).

#### `generateStealthAddress(stealthMetaAddress)`

Generate a one-time stealth address for a payment.

```typescript
import { generateStealthAddress } from '@galeon/stealth'

const { stealthAddress, ephemeralPublicKey, viewTag } = generateStealthAddress('st:mnt:0x...')

// stealthAddress     - 0x... (send funds here)
// ephemeralPublicKey - 33 bytes (include in announcement)
// viewTag            - 0-255 (for efficient scanning)
```

#### `generateStealthAddressDeterministic(metaAddress, ephemeralPrivateKey)`

Generate a stealth address with a specific ephemeral key (for testing).

```typescript
import { generateStealthAddressDeterministic } from '@galeon/stealth'

const ephemeralKey = new Uint8Array(32).fill(1)
const result = generateStealthAddressDeterministic(metaAddress, ephemeralKey)
```

#### `computeViewTag(ephemeralPublicKey, viewingPrivateKey)`

Compute the view tag for an ephemeral key (for quick filtering).

```typescript
import { computeViewTag } from '@galeon/stealth'

const viewTag = computeViewTag(ephemeralPubKey, viewingPrivKey) // 0-255
```

#### `deriveStealthPrivateKey(ephemeralPublicKey, spendingPrivateKey, viewingPrivateKey)`

Derive the private key to control a stealth address.

```typescript
import { deriveStealthPrivateKey } from '@galeon/stealth'

const { stealthAddress, stealthPrivateKey } = deriveStealthPrivateKey(
  ephemeralPubKey,
  spendingPrivKey,
  viewingPrivKey
)
// Use stealthPrivateKey to sign transactions from stealthAddress
```

#### `prepareEOAPayment(recipientAddress)`

Prepare payment parameters for a regular EOA recipient. Use this when paying to a regular wallet (not a stealth meta-address). The sender still gets privacy benefits when using Fog Mode.

```typescript
import { prepareEOAPayment } from '@galeon/stealth'

// Fog Mode: pay to regular wallet with sender privacy
const params = prepareEOAPayment('0x1234...abcd')

// Use with GaleonRegistry.payNative
await contract.payNative(
  params.recipient, // The EOA address
  params.ephemeralPublicKey, // 33 zero bytes
  params.viewTag, // 0
  receiptHash,
  { value: amount }
)
```

#### `prepareStealthPayment(stealthMetaAddress)`

Prepare payment parameters for a stealth meta-address recipient. Wrapper around `generateStealthAddress` with a consistent return format.

```typescript
import { prepareStealthPayment } from '@galeon/stealth'

const params = prepareStealthPayment('st:mnt:0x...')

// Use with GaleonRegistry.payNative
await contract.payNative(
  params.recipient, // One-time stealth address
  params.ephemeralPublicKey, // For recipient to scan
  params.viewTag, // For efficient filtering
  receiptHash,
  { value: amount }
)
```

**When to use:**

- `prepareEOAPayment` - Recipient is a regular wallet (sender privacy only via Fog Mode)
- `prepareStealthPayment` - Recipient has stealth keys (full sender + recipient privacy)

---

### Scanning

`scanAnnouncements` and `checkAnnouncement` use the legacy x-only encoding.
New code uses `scanErc5564Announcements` and `checkErc5564Announcement`, which
take the same parameters.

#### `scanAnnouncements(announcements, spendingPrivateKey, viewingPrivateKey)`

Scan announcements to find payments belonging to your keys.

```typescript
import { scanAnnouncements } from '@galeon/stealth'

const payments = scanAnnouncements(announcements, keys.spendingPrivateKey, keys.viewingPrivateKey)

for (const payment of payments) {
  console.log(`Found payment:`)
  console.log(`  Address: ${payment.stealthAddress}`)
  console.log(`  Amount: ${payment.amount}`)
  console.log(`  Token: ${payment.token ?? 'native'}`)
  console.log(`  Receipt: ${payment.receiptHash}`)
  console.log(`  Block: ${payment.blockNumber}`)
}
```

**Performance:** View tags filter ~99.6% of irrelevant announcements in O(1).

#### `checkAnnouncement(announcement, spendingPrivateKey, viewingPrivateKey)`

Check a single announcement (for real-time monitoring).

```typescript
import { checkAnnouncement } from '@galeon/stealth'

const payment = checkAnnouncement(announcement, spendingPrivKey, viewingPrivKey)
if (payment) {
  console.log('Payment received!')
}
```

#### `buildAnnouncementMetadata(viewTag, receiptHash, token?, amount?)`

Build metadata bytes for an announcement.

```typescript
import { buildAnnouncementMetadata } from '@galeon/stealth'

// Native payment
const nativeMeta = buildAnnouncementMetadata(viewTag, receiptHash)

// Token payment
const tokenMeta = buildAnnouncementMetadata(viewTag, receiptHash, tokenAddr, amount)
```

---

### Configuration

#### `getChainConfig(chainId)`

Get configuration for a supported chain.

```typescript
import { getChainConfig } from '@galeon/stealth'

const config = getChainConfig(5000) // Mantle Mainnet
// config.rpcUrl, config.explorer, config.contracts, etc.
```

#### `getContracts(chainId)`

Get contract addresses for a chain.

```typescript
import { getContracts } from '@galeon/stealth'

const contracts = getContracts(5000)
// contracts.announcer, contracts.registry, contracts.galeon, contracts.tender
```

#### `getSupportedTokens(chainId)`

Get supported tokens for a chain.

```typescript
import { getSupportedTokens } from '@galeon/stealth'

const tokens = getSupportedTokens(5000)
// [{ address: '0x...', symbol: 'USDT', decimals: 6 }, ...]
```

#### Constants

```typescript
import { SCHEME_ID, chains, supportedTokens } from '@galeon/stealth'

SCHEME_ID // 1 (secp256k1 with view tags)
chains // { 5000: {...}, 5003: {...} }
```

---

## Types

```typescript
// Stealth meta-address format
type StealthMetaAddress = `st:${'eth' | 'mnt'}:0x${string}`

// Stealth key set
interface StealthKeys {
  spendingPrivateKey: Uint8Array // 32 bytes
  spendingPublicKey: Uint8Array // 33 bytes (compressed)
  viewingPrivateKey: Uint8Array // 32 bytes
  viewingPublicKey: Uint8Array // 33 bytes (compressed)
  stealthMetaAddress: StealthMetaAddress
}

// Generated stealth address result
interface StealthAddressResult {
  stealthAddress: `0x${string}`
  ephemeralPublicKey: Uint8Array // 33 bytes
  viewTag: number // 0-255
}

// On-chain announcement
interface Announcement {
  stealthAddress: `0x${string}`
  ephemeralPubKey: Uint8Array // 33 bytes
  metadata: Uint8Array
  txHash: `0x${string}`
  blockNumber: bigint
}

// Scanned payment
interface ScannedPayment {
  stealthAddress: `0x${string}`
  stealthPrivateKey: Uint8Array // 32 bytes (to claim funds)
  amount: bigint
  token: `0x${string}` | null // null = native currency
  receiptHash: `0x${string}`
  txHash: `0x${string}`
  blockNumber: bigint
}

// Chain configuration
interface ChainConfig {
  chainId: number
  name: string
  rpcUrl: string
  explorer: string
  nativeCurrency: { name: string; symbol: string; decimals: number }
  contracts: {
    announcer: `0x${string}`
    registry: `0x${string}`
    galeon: `0x${string}`
    tender: `0x${string}`
  }
}
```

---

## Cryptographic Details

### Key Derivation

New keys come from a BIP-39 seed through BIP-32 (see
[Seed-based keys](#seed-based-keys)).

The prototype's keys are derived from a wallet signature using HKDF-SHA256
with domain separation:

```
spending_key = HKDF(signature, salt, "galeon-stealth-spending-v1")
viewing_key  = HKDF(signature, salt, "galeon-stealth-viewing-v1")
```

Port-specific keys use the port index as additional salt:

```
port_spending = HKDF(signature, port_salt, "galeon-port-derivation-v1-spending")
port_viewing  = HKDF(signature, port_salt, "galeon-port-derivation-v1-viewing")
```

### Stealth Address Generation

1. Generate random ephemeral key pair: `(r, R = r*G)`
2. Compute shared secret: `S = r * V` (V = viewing public key)
3. Hash shared secret: `h = keccak256(S)` with `S` as the 33-byte compressed
   point (ERC-5564). The legacy functions hash `S.x` (32 bytes) instead.
4. Derive stealth public key: `P = K + h*G` (K = spending public key)
5. Derive Ethereum address: `addr = keccak256(P)[12:]`
6. View tag: `h[0]`

### Stealth Private Key Derivation

```
stealth_private_key = (spending_private_key + h) mod n
```

### Dependencies

- `@noble/curves` - secp256k1 elliptic curve operations
- `@noble/hashes` - SHA256, Keccak256, HKDF
- `@scure/bip39`, `@scure/bip32` - seed phrase and BIP-32 derivation

---

## Contract Addresses

### Mantle Mainnet (5000)

| Contract  | Address                                      |
| --------- | -------------------------------------------- |
| Announcer | `0x8C04238c49e22EB687ad706bEe645698ccF41153` |
| Registry  | `0xE6586103756082bf3E43D3BB73f9fE479f0BDc22` |
| Galeon    | `0x9bcDb96a9Ff9b492e07f9E4909DF143266271e9D` |

### Other Chains

ERC-5564 and ERC-6538 are EIP standards with canonical deployments on some chains:

- Check [eip5564.eth](https://etherscan.io/address/eip5564.eth) for existing Announcer
- Check [eip6538.eth](https://etherscan.io/address/eip6538.eth) for existing Registry

Use `updateContractAddresses()` to configure existing deployments:

```typescript
import { updateContractAddresses } from '@galeon/stealth'

updateContractAddresses(1, {
  announcer: '0x...', // Existing ERC-5564
  registry: '0x...', // Existing ERC-6538
  galeon: '0x...', // Deploy GaleonRegistry
})
```

---

## Testing

```bash
pnpm test
```

The suite covers key derivation, address generation, scanning and invalid
inputs, with property-based tests (fast-check). `src/erc5564.test.ts` checks
the ERC-5564 functions against 200 vectors from the ScopeLift reference SDK
and pins the legacy outputs.

To regenerate the vectors (deterministic inputs, so the file only changes if
the SDK's output does):

```bash
pnpm vectors:erc5564
```
