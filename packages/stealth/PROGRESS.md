# Stealth Library (packages/stealth) Progress

> ERC-5564 scheme 1 stealth addresses with seed-based keys
> Last updated: 2026-12-21

## Status

The package is ERC-5564 scheme 1 only and derives keys from a BIP-39 seed only.
It has not been audited. The seed derivation path is a proposal pending review.

## Modules

- [x] `erc5564.ts` - address generation, view tag and stealth private key, hashing the 33-byte compressed shared point
- [x] `scan.ts` - announcement scanning with the viewing private key and the spending public key, metadata returned unparsed
- [x] `seed-keys.ts` - BIP-39 (English and Spanish) / BIP-32 keys on `m/5564'/60'/{account}'/{0,1}'`
- [x] `meta-address.ts` - `st:base:` meta-addresses, keys checked to be on the curve
- [x] `utils.ts` - validated hex and byte helpers

## 2026-12-21: review follow-ups

- Scans take the spending public key and return no private key. `deriveErc5564StealthPrivateKey` derives it when spending
- Spanish recovery phrases are accepted
- The seed and the private keys of the BIP-32 nodes on the way to the result are cleared after use. Library temporaries are not
- A meta-address with a repeated `0x` is rejected
- The vector generator has its own lockfile in `scripts/vectors`, so the SDK no longer brings `@noble` 1.x into the repository's lockfile

## 2026-12-21: meta-addresses name Base

- Meta-addresses start with `st:base:`, because Base is the primary network ([decision record 0001](../../docs/decisions/0001-2027-architecture.md)). Any other prefix is rejected.

## 2026-12-19: prototype paths removed

The 2025 prototype apps are no longer on `main`, so the code kept for them is gone:

- x-only shared-secret functions (`*Legacy*`) and their unprefixed deprecated aliases
- signature-based key derivation, Port keys (v1 and v2) and pool master keys
- `createStealthClient`, the Mantle chain and token configuration, `st:mnt:` meta-addresses
- the prototype's payment helpers (`prepareEOAPayment`, `prepareStealthPayment`) and its metadata format (`buildAnnouncementMetadata`, receipt hash, Port ID, token and amount)

Private keys are now range-checked everywhere, including the recipient keys in a scan, which before returned no payments for an invalid viewing key instead of throwing.

## 2026-12-18: ERC-5564 alignment and seed keys

- [x] Scheme 1 functions hashing the 33-byte compressed shared point
- [x] 200 reference vectors from @scopelift/stealth-address-sdk (`pnpm vectors:erc5564`), 200/200 pass
- [x] Seed-based keys

## Tests

`pnpm --filter @galeon/stealth test:coverage`: 289 tests, 100% of lines.

- [x] ERC-5564 reference vectors (200), plus a wrong view tag on each
- [x] Seed derivation pinned against BIP-39 reference seeds, and Spanish phrases against a seed computed by Node
- [x] Invalid keys (zero, the curve order, above it, wrong length) and points off the curve
- [x] Malformed meta-addresses and announcements
- [x] View-tag mismatches and scan false positives, including real view-tag collisions
- [x] Property-based tests (fast-check)

## Next

- [ ] Take the prefix from the chain profile, with `st:basesep:` proposed for Base Sepolia, before a testnet wallet shows an address
- [ ] Review of the seed derivation path before any wallet ships with it

## Notes

**ERC-5564 scheme ID:** `1` (secp256k1 with view tags)

- ERC-5564: https://eips.ethereum.org/EIPS/eip-5564
- ERC-6538: https://eips.ethereum.org/EIPS/eip-6538
