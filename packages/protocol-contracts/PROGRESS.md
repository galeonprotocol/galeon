# Protocol contracts progress

## Done

- The interface of the first test vault: 20 functions, 7 events and 37 errors, with the rules in its comments.
- The JSON ABI for the app and the relay, checked against the interface and a reviewed list of its entries.
- A test that fails when any entry of the ABI changes or an enum gets a new last member, with sample bytes that ethers also produces.
- The two generated Poseidon contracts, with a script that makes them again and refuses any other result. They match the wallet's library on 200 inputs.
- The state tree and the keystore tree. Their roots match the wallet's library from 1 to 33 leaves and at the last place, and one leaf more is refused.
- The root records and rules: 30 minutes for a replaced state root, every past keystore root, and only the current approved root.
- The gas of one insert in each tree, saved in `snapshots/TreeGas.json`. A test fails if it changes.
- The three verifiers, generated from the committed keys by a script that refuses any other result. They accept one real proof each and refuse it with any signal or point altered.
- Proof contexts, running hashes and typed signatures. They match every value of the calls the app shares.
- The vault with its fixed settings, all reads and `register`, with a test for each refusal.
- Deposits and approvals. A deposit is tested up to the proof, and the transfers on their own.
- Withdrawals, private payments and public returns, tested up to the proof.
- The gas of a registration and of an approvals update, saved in `snapshots/VaultGas.json`, and the size of every call in `snapshots/CallSize.json`.
- After each refused call, a comparison of every storage slot it wrote, in the vault and in USDC.

## Not done

- No accepted deposit, withdrawal or public return is tested yet. Each needs a real proof for the test address. The same goes for its gas and for random sequences of operations.
- CI doesn't install Foundry, so the contract tests and the ABI checks run by hand.
- No security review.

## Next

- Real proofs for the test address, and the accepted cases with them.
- Foundry in CI, pinned by SHA-256, before the pull request with the vault is merged.
