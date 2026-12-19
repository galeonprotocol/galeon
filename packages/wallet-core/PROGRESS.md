# Wallet core progress

## Done

- Keys, notes, envelopes, scan and two-source restore on BLS12-381.
- Inputs and expected public signals for `deposit`, `transact_1x1` and `ragequit`.
- Test values for owner indexes 0 and 1, rotations 0 and 1, versions 1 and 2.
- Faster restore: trees built once and cached, indexed scan, WebAssembly X25519 and workers, resumable progress, the final-state check as the default, and all deposit fields compared across sources.
- A test open through the chosen opener before each scan.
- Envelope format version 2 with a KEM id: X25519 HPKE implemented, hybrid X25519 + ML-KEM and seed-key self-notes reserved and rejected (#75).

## Next

- Hybrid X25519 + ML-KEM envelopes and seed-key self-notes, on the reserved KEM ids.
- A prover in the package for the BLS12-381 circuit builds. `research/2027/wallet-run` has a working one.
- An event source for the vault, once its interface is agreed.
- Inputs for `transact_1x5`.
- A running hash of deliveries (leaf index, commitment, envelope hash) in the final-state check, once the vault's summary read call defines it (#27).
