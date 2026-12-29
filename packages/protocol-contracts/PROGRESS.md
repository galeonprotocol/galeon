# Protocol contracts progress

## Done

- The interface of the first test vault: 25 functions, 7 events and 38 errors, with the rules in its comments. Anyone can read the addresses of the three verifiers and two hash contracts from the vault.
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
- Before each proof, a check that enough gas is left for the verifier. With less, the call gets `NotEnoughGas`, and the same proof works with more gas. A test measures what each verifier needs with real proofs, and fails if the vault's number is below it or far above it.
- Real calls with many gas limits, from far too low to enough. None gets `InvalidProof`, and no refused call changes anything.
- Tests for a USDC that blocks an address or pauses, and a chain without the BLS12-381 operations.
- The suite with only the Yul optimizer off, `pnpm test:no-yul`: 224 of the 247 tests, all passed. It leaves out the 23 gas snapshot tests. The hash contracts and verifiers keep their stored code, which was built with the normal settings.
- The configuration file behind `configId`, with its exact bytes. Tests compare it with the tree depths, envelope length, verification keys and signal order that the code uses. The deployment script refuses any `configId` that isn't the hash of the `config.json` it comes with.
- Vaults with another `configId`, publisher, cap, token and deployment block. The tests fail if the vault ignores one of them.
- The roots in the middle of both trees, the order of the stored variables, signatures with a high `s`, and the order of the checks in a public return.
- The limits of this test vault, listed in the README.
- A deployment script for local chains. It simulates by default, sends only to anvil on 127.0.0.1, and compares the code of every contract, every setting and the token with what they should be.
- A bundle without contract source that starts a copy of Base Sepolia, or an empty chain, with the vault on it.
- By hand on a copy of Base Sepolia: the BLS12-381 operations work, and the verifiers accept their real proofs. With the code of its USDC, the main line runs with real proofs, and a deposit costs 8,676 more gas, or 12,643 with a fee.
- That USDC blocks and pauses transfers in the same cases as the one in the tests, with other error texts. While paused it also refuses `approve`.
- On 28 December 2026, the vault with the app, wallet and relay on a local copy of Base Sepolia: registration, deposits, approvals, withdrawals, a restore from the recovery phrase, a private payment, and public returns with and without a fee. The proofs were made in Node for that chain, vault and token.
- That test used the code of pull requests #98, #105 and #109, a file that connects the app to the ABI, and a change in how the app tries a call.
- A CI job, `Test Contracts`, with Foundry and Solidity pinned by SHA-256. It runs the format check, both suites, the checks of the ABI and the generated files, and the local chain tests. The CI gate requires it. The contract tests now run on GitHub too.

## Not done

- CI doesn't test the copy of Base Sepolia, because it needs a public network.
- No test with the app in a browser or on a phone, or with a paymaster.
- No test in this branch repeats the run with the app, wallet and relay.
- Not audited. The generated hash code has had no review, and the proof keys are for test money only.
- The deployment script can't send to a real network.
- The USDC address of Base Sepolia hasn't been compared with Circle's public list.

## Next

- The same path in a browser and on a phone, and with a paymaster. The app also needs the file that connects it to the ABI and the change in how it tries a call.
