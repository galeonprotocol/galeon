# Protocol contracts progress

## Done

- The interface of the first test vault: 20 functions, 7 events and 37 errors, with the rules in its comments.
- The JSON ABI for the app and the relay, checked against the interface and a reviewed list of its entries.
- A test that fails when any entry of the ABI changes or an enum gets a new last member, with sample bytes that ethers also produces.
- The two generated Poseidon contracts, with a script that makes them again and refuses any other result. They match the wallet's library on 200 inputs.
- The state tree and the keystore tree. Their roots match the wallet's library from 1 to 33 leaves and at the last place, and one leaf more is refused.
- The root records and rules: 30 minutes for a replaced state root, every past keystore root, and only the current approved root.
- The three verifiers, generated from the committed keys by a script that refuses any other result. They accept one real proof each and refuse it with any signal or point altered.
- Proof contexts, running hashes and typed signatures. They match every value of the calls the app shares.
- The vault with all its operations and reads. Each check has a test that refuses, and a real proof that is accepted.
- Two registrations, three deposits, one approval, three withdrawals and two public returns in a row with real proofs. After each one, every event, balance, root, size and running hash is compared.
- Valid proofs that must still be refused: sent twice, changed, for another chain or vault, or while USDC misbehaves. After each refusal, every storage slot it wrote is compared.
- Random sequences of real and changed calls, compared with a model after each step and rebuilt from the events.
- The gas of every operation, normal and worst case, in `snapshots/`, and the size of every call. A test fails if one changes.
- The constructor tests both hash contracts and the three verifiers, and a wrong one stops the deployment. The README lists what it can't notice.
- Tests for a USDC that blocks an address or pauses, and a chain without the BLS12-381 operations.
- The suite with only the Yul optimizer off, `pnpm test:no-yul`: 192 of the 215 tests, all passed. It leaves out the 23 gas snapshot tests. The hash contracts and verifiers keep their stored code, which was built with the normal settings.

## Not done

- CI doesn't install Foundry, so the contract tests and the ABI checks run by hand.
- No test with the real USDC contract, or on a copy of Base Sepolia.
- No test with the wallet, prover and relay together.
- Not audited. The generated hash code has had no review, and the proof keys are for test money only.
- No deployment script, and no check of the five contracts' code at deployment.

## Next

- The whole path with the wallet, prover and relay on a local copy of Base Sepolia. The vault address changes, so it needs its own proofs.
- Foundry in CI, pinned by SHA-256, before the pull request with the vault is merged.
