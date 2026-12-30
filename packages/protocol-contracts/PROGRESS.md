# Protocol contracts progress

## Done

- The interface of the first test vault: 33 functions, 16 events and 39 errors, with the rules in its comments. Anyone can read the addresses of the three verifiers and two hash contracts from the vault.
- The JSON ABI for the app and the relay, checked against the interface and a reviewed list of its entries.
- A second JSON ABI, `GaleonVaultAdmin.json`, with only what the two admins need: 21 functions, 10 events and 17 errors. The README of `packages/vault-abi` says how a Safe uses it. The app doesn't need it.
- A test that fails when any entry of the ABI changes or an enum gets a new last member, with sample bytes that ethers also produces.
- The two generated Poseidon contracts, with a script that makes them again and refuses any other result. They match the wallet's library on 200 inputs.
- The state tree and the keystore tree. Their roots match the wallet's library from 1 to 33 leaves and at the last place, and one leaf more is refused.
- The root records and rules: 30 minutes for a replaced state root, every past keystore root, and only the current approved root.
- Changeable settings: the cap, the largest deposit, the approvals publisher and the approvals encryption key. A settings admin changes them and can hand over its role.
- Upgrades, with OpenZeppelin's `ERC1967Proxy` and `UUPSUpgradeable` 5.6.1. The upgrade admin can hand over its power or give it up for good. An upgrade is refused if a fixed value, the summary, the total owed, the deposit count, the signing domain, a setting or an admin would be another one, if two maps have changed places, or if the release number doesn't go up.
- A test record for each map, in a slot that no operation can reach. With real proofs, each pair of swapped maps is refused, and so is each map in the place of any other stored slot of a vault in use, with an approvals key that isn't the value of a test record. And no operation or read of the app touches a test record.
- The same vault without upgrades, `FixedGaleonVault`. The main line runs on both.
- Upgrades of a vault in use, with real proofs: after each call of the main line, two and three in a row, and every refusal. Two releases in a row that add variables, maps and an operation work, with calls to the new operations between the old ones. The code contract by itself, a second initialisation, another proxy type and an upgrade from inside a transfer are refused.
- A list of the stored variables in `abi/storage.txt`, compared with the compiler's, and a test for each size limit: 24,000 bytes in the normal build, and 24,576 without the Yul optimizer.
- Each check of an upgrade, of a caller and of a setting was removed once in a temporary copy. A test other than the gas snapshots noticed each one.
- The three verifiers, generated from the committed keys by a script that refuses any other result. They accept one real proof each and refuse it with any signal or point altered.
- Proof contexts, running hashes and typed signatures. They match every value of the calls the app shares.
- What an owner signs for a public return, in the README, with an example. Its digest and signature are made with ethers and again with Foundry, and the vault's own code accepts them for the example's domain. A whole call works with the same key and fields up to the proof.
- The owner alone, without a fee or a signature, has no deadline. A real proof works with a deadline of zero, one that has passed and one 30 minutes ahead.
- The vault with all its operations and reads. Each check has a test that refuses, and a real proof that is accepted.
- Two registrations, three deposits, one approval, three withdrawals and two public returns in a row with real proofs. After each one, every event, balance, root, size and running hash is compared.
- Valid proofs that must still be refused: sent twice, changed, for another chain or vault, or while USDC misbehaves. After each refusal, every storage slot it wrote is compared.
- Random sequences of real and changed calls, changes of settings and admins, and upgrades, compared with a model after each step and rebuilt from the events.
- The gas of every operation, normal and worst case, in `snapshots/`, and the size of every call. A test fails if one changes.
- The constructor tests both hash contracts and the three verifiers, and a wrong one stops the deployment. The README lists what it can't notice.
- Before each proof, a check that enough gas is left for the verifier. With less, the call gets `NotEnoughGas`, and the same proof works with more gas. A test measures what each verifier needs with real proofs, and fails if the vault's number is below it or far above it.
- Real calls with many gas limits, from far too low to enough. None gets `InvalidProof`, and no refused call changes anything.
- Tests for a USDC that blocks an address or pauses, and a chain without the BLS12-381 operations.
- The suite with only the Yul optimizer off, `pnpm test:no-yul`: 294 of the 322 tests, all passed. It leaves out the 26 gas snapshot tests and the 2 of the 24,000 byte limit. The hash contracts and verifiers keep their stored code, which was built with the normal settings.
- The configuration file behind `configId`, with its exact bytes. Tests compare it with the tree depths, envelope length, verification keys and signal order that the code uses. The deployment script refuses any `configId` that isn't the hash of the `config.json` it comes with.
- Vaults with another `configId`, publisher, cap, token and deployment block. The tests fail if the vault ignores one of them.
- The roots in the middle of both trees, the order of the stored variables, signatures with a high `s`, and the order of the checks in a public return.
- The limits of this test vault, listed in the README.
- A deployment script for local chains. It simulates by default, sends only to anvil on 127.0.0.1, and compares the code of every contract, every setting, both admins and the token with what they should be. It asks each verifier about its real proof and about one with a changed signal, so a chain without the BLS12-381 operations is refused. It records the vault, its code, the release number, every transaction and the hash of every contract's code, and its check compares them with the chain.
- A separate route for Base Sepolia, the only public network it can deploy to. It refuses public test accounts, wrong checksums, a publisher with another role, and an admin that is neither the deployer nor a contract. It simulates, shows the whole decision on one screen, and sends after the operator types the planned address. `cast` signs with an encrypted keystore. The record exists before the first transaction, and a deployment that stops can be continued without a second vault.
- Settings for Base Sepolia, with a test that pins them. One account deploys the vault and has both admin roles. The cap and the settings maximum are 10,000 USDC, and the largest deposit is 1,000 USDC. The script accepts only one token, the USDC in Circle's public list.
- Two rehearsal releases, a command that prepares each upgrade for its admin, and a rehearsal of the whole route: deploy, check, change a setting, upgrade twice, hand both admin roles to a contract and check again. The tests run it on an empty local chain.
- The check for Base Sepolia compares the running code with the build of the release that the vault reports, and each upgrade in the record with the chain and the bundle. It names an upgrade that the vault doesn't run and that has no transaction on the chain, and goes on. If a final block has used the nonce of such an upgrade, the next run creates its code with a new one. The check refuses a node whose latest block is older than its final one, or that gives no final block. A newer bundle with the same contracts can check and upgrade a finished deployment, and the guide says which bundle each step needs.
- A bundle names the commit it was built from, and its hashes are compared with its code when it is read. The export refuses code that was compiled with other settings than those of `foundry.toml`.
- A bundle without contract source that starts a copy of Base Sepolia, or an empty chain, with the vault on it.
- By hand on a copy of Base Sepolia, with the vault before settings and upgrades: the BLS12-381 operations work, and the verifiers accept their real proofs. With the code of its USDC, the main line runs with real proofs, and a deposit costs 8,676 more gas, or 12,643 with a fee.
- That USDC blocks and pauses transfers in the same cases as the one in the tests, with other error texts. While paused it also refuses `approve`.
- On 28 December 2026, the vault before settings and upgrades with the app, wallet and relay on a local copy of Base Sepolia: registration, deposits, approvals, withdrawals, a restore from the recovery phrase, a private payment, and public returns with and without a fee. The proofs were made in Node for that chain, vault and token.
- That test used the code of pull requests #98, #105 and #109, a file that connects the app to the ABI, and a change in how the app tries a call.
- A CI job, `Test Contracts`, with Foundry and Solidity pinned by SHA-256. It runs the format check, both suites, the checks of the ABI and the generated files, and the local chain tests. The CI gate requires it. The contract tests now run on GitHub too.

## Not done

- The app and the relay don't know the new reads, events and `DepositTooLarge` yet, and don't compare the release number.
- The vault isn't deployed to a public network.
- On Base Sepolia one key can change the code and the settings. A group of signers has to take over the upgrade role before real money.
- The rehearsal doesn't sign with a Safe, and its deposits and proofs come in a later test.
- No Safe has used the ABI of the admins yet.
- An upgrade takes effect at once. A vault with real money needs a public wait, for example a waiting contract as the upgrade admin.
- CI doesn't test a copy of Base Sepolia, because it needs a public network. The whole rehearsal passed on one by hand.
- No test with the app in a browser or on a phone, or with a paymaster.
- No test in this branch repeats the run with the app, wallet and relay.
- Not audited. The generated hash code has had no review, and the proof keys are for test money only.

## Next

- The same path in a browser and on a phone, and with a paymaster. The app also needs the file that connects it to the ABI. `main` already has the change in how it tries a call.
