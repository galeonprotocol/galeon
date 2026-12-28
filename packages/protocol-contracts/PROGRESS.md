# Protocol contracts progress

## Done

- The interface of the first test vault: 20 functions, 7 events and 36 errors, with the rules in its comments.
- The JSON ABI for the app and the relay, checked against the interface and a reviewed list of its entries.
- A test that fails when any entry of the ABI changes or an enum gets a new last member, with sample bytes that ethers also produces.
- The two generated Poseidon contracts, with a script that makes them again and refuses any other result.

## Not done

- No contract has any logic. There is nothing to deploy, and the rules in the comments are not enforced or tested yet.
- CI doesn't install Foundry, so the contract tests and the ABI checks run by hand.
- No security review.

## Next

- Tests that compare the Poseidon contracts with the wallet's library.
- The state tree, the keystore tree and the root records.
- The verifiers and the five operations, tested with real proofs.
- Foundry in CI, pinned by SHA-256, with the first contract that has logic.
