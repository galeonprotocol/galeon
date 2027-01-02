# Wallet core progress

## Done

- Keys, notes, envelopes, scan and two-source restore on BLS12-381.
- Inputs and expected public signals for `deposit`, `transact_1x1` and `ragequit`.
- Keys and owner addresses that differ in every vault, bound to chain, vault address and version. Test values from an independent calculation in Python.
- Faster restore: trees built once and cached, indexed scan, WebAssembly X25519 and workers, resumable progress, the final-state check as the default, and all deposit fields compared across sources.
- A test open through the chosen opener before each scan.
- Repeated checks and scans of a growing history, over frozen events, do only the work for what is new.
- Envelope format version 2 with a KEM id: X25519 HPKE implemented, hybrid X25519 + ML-KEM and seed-key self-notes reserved and rejected (#75).
- A prover for the `Prover` interface, in `packages/prover`.
- The contexts of deposits and withdrawals, the running hashes of spent notes and deliveries, and the owner's registration signature, checked against values from Foundry's `cast`.
- Test vectors that a vault contract can run too, in `test/vectors`: hashes, registrations, trees, envelopes, contexts, signals, at least one real proof per circuit, and 40 calls to refuse. The values that aren't proofs come from an independent calculation in Python. No contract has run them yet.
- Public exits (`ExitEvent`) mark a note as spent. Empty deposits, repeated notes and oversized or replaced key records no longer stop a scan.
- The terms of a public return and the transaction with which the owner sends it. The signature that lets someone else send it is missing.
- `readPhrase` reads 12 words as people type them, in Spanish or English, and says what is wrong with them as a value, never in an error.
- Restore of keys that were registered more than once.
- The code a person shares to get paid, in `src/code.ts`: bech32m with a prefix for each network. Tested with values from an independent calculation in Python, and with every single-character mistake in them.
- A decryption engine that breaks during a scan is an error, not an empty wallet.
- A reader for the files of the [history service](../../apps/history/README.md), for both of its streams, which checks every hash, count and place and can compare the events with the vault's summary. The app doesn't use it yet.

## Next

- Hybrid X25519 + ML-KEM envelopes and seed-key self-notes, on the reserved KEM ids.
- Inputs for `transact_1x5`.
