# Circuits progress

## Done

- `deposit`, `transact_1x1` and `ragequit` for BLS12-381, built from pinned sources with circom 2.2.3.
- Throwaway Groth16 keys for the first test vault, from a local phase 1. The verification keys and the hashes of every file are in `keys/`.
- One command that makes a setup, and one that checks it.
- Tests with real proofs, valid and altered, for each committed key.

## Not done

- No public setup record. [#92](https://github.com/galeonprotocol/galeon/issues/92) needs keys on a public BLS12-381 phase 1.
- No security review of the circuits or of the hash constants.
- The check has run on Linux only.
- The proving keys are a workflow artifact that expires after 90 days, not a release. A second copy exists outside GitHub.

## Next

- A public phase 1 and a recorded phase 2, checked by someone who didn't run them.
- `transact_1x5`, when a vault needs it.
