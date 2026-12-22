---
paths: packages/stealth/**/*.ts
---

# Stealth Library (@galeon/stealth)

ERC-5564 scheme 1 stealth addresses (secp256k1 with view tags). Keys come from
a BIP-39 seed only.

## Dependencies

- @noble/curves (secp256k1), @noble/hashes (keccak256)
- @scure/bip32, @scure/bip39 (seed derivation)

Keep `@noble/*` on the version `@scure/*` depends on, so one copy ships.

## Structure

```
src/erc5564.ts       # Address generation, view tag, stealth private key
src/scan.ts          # Announcement scanning
src/seed-keys.ts     # BIP-39 / BIP-32 key derivation
src/meta-address.ts  # st:base: and st:basesep: meta-addresses
src/chains.ts        # Supported chain IDs and their short names
src/utils.ts         # Validated hex and byte helpers
src/types.ts         # Exported types
```

## Rules

- Match the ERC-5564 reference: every change keeps the 200 vectors in `test-vectors/erc5564-scheme1.json` passing
- No signature-based keys and no non-standard encodings
- Throw on invalid keys and points; a scan skips bad announcements but never invalid recipient keys
- Property-based tests with fast-check, and negative tests for every input check
- No side effects in pure functions
