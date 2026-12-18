# Wallet core progress

## Done

- Keys, notes, envelopes, scan and two-source restore on BLS12-381.
- Inputs and expected public signals for `deposit`, `transact_1x1` and `ragequit`.
- Test values for owner indexes 0 and 1, rotations 0 and 1, versions 1 and 2.

## Next

- A prover for the BLS12-381 circuit builds behind the `Prover` interface, with a full restore and spend.
- An event source for the vault, once its interface is agreed.
- Inputs for `transact_1x5`.
