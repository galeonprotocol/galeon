# 0002 — Toolchain and hash source for the first test vault

- Status: **Accepted** on 30 Dec 2026 in [#111](https://github.com/galeonprotocol/galeon/pull/111)
- Date: 26 Dec 2026
- Issue: [#27](https://github.com/galeonprotocol/galeon/issues/27)
- Supersedes: nothing. It adds to [0001](0001-2027-architecture.md), which left the contract toolchain open

## Context

The first vault verifies BLS12-381 Groth16 proofs, so its tools must run the EVM's BLS12-381 operations (EIP-2537) in tests and on a local copy of Base. It also has to hash tree nodes with the same Poseidon as the circuits and the wallet. Our rules allow audited libraries only, and we found no published audit of a Solidity Poseidon for BLS12-381.

The vault holds test assets only and will be thrown away. [0003](0003-settings-and-upgrades.md) covers its settings and upgrades.

## Options

**Toolchain.** We ran both candidates with the keys and proofs of [#96](https://github.com/galeonprotocol/galeon/pull/96), in local tests, so the figures are preliminary.

|                                             | Foundry 1.11.0           | Hardhat 3.25.0                            |
| ------------------------------------------- | ------------------------ | ----------------------------------------- |
| Valid proofs accepted, altered ones refused | Yes                      | Yes                                       |
| Local copy of Base Sepolia, recent blocks   | 9 of 9 passed            | 10 of 11 passed, with extra configuration |
| Compiled bytecode                           | Same                     | Same                                      |
| Fuzz and invariant tests                    | Built in                 | Built in                                  |
| Symbolic and mutation tests                 | Built in, early versions | Not built in                              |

Both need the Prague rules or later. On Cancun, valid proofs are refused because the operations don't exist.

**Poseidon.**

- **Generate it** with the [circomlibjs](https://github.com/iden3/circomlibjs) 0.1.7 contract generator, replacing its BN254 field, round counts and constants with ours. The generated 2- and 3-input contracts matched the wallet's library on 1,006 inputs. They cost 28,574 and 45,128 gas. These figures also come from local tests.
- **Use [a published BLS12-381 version](https://github.com/tokamak-network/Poseidon-EVM-BLS12381).** Its optimized contract cost about twice the gas in our test and was over the 24,576-byte contract size limit.
- **Use [Poseidon2](https://github.com/TaceoLabs/poseidon2-solidity).** It is a different hash, so it doesn't match the circuits.
- **Write our own.** It would be unaudited too, with more new code to review.

## Decision

1. **Foundry 1.11.0 and Solidity 0.8.39.** The snarkjs verifiers don't compile with Solidity 0.9. Hardhat stays the fallback, because the contracts and most tests would move unchanged.
2. **Generated Poseidon, as an exception for test assets only.** The tool version, constants, changes and comparison values will be recorded with the generated contracts, so that anyone can make the same ones. An independent review is required before any real funds.
3. **The keystore is part of the vault contract.** Each vault has its own keystore at an address that never changes, so a separate contract would add calls and no benefit. We split it only if the contract gets too large.
4. **One configuration file per vault.** `configId` is the Keccak-256 of its exact bytes. It names the curve, hash, circuits, keys, signal order, trees and envelope.

## Consequences

- The generated Poseidon reduces its inputs, so `x` and `x` plus the field order give the same hash. The vault must refuse any value at or above the field order before hashing, and tests must cover it.
- The constants match our recalculation with the Poseidon authors' published procedure. That checks the values and doesn't replace a review.
- Foundry can fake any call with a test instruction. [`check-proofs.mjs`](../../scripts/check-proofs.mjs) refuses those instructions in Solidity files. It reads text only, so a review still has to look for other ways around it.
- circomlibjs is LGPL-3.0 in its generator file and GPL-3.0 in its package. We record both and settle it before real funds.
- CI installs Foundry and Solidity from their releases, pinned by SHA-256, and runs the contract tests in a job that the CI gate requires. That job has to pass before the pull request that adds the vault is merged.

We reopen this if Foundry stops supporting something the vault needs on Base, if a reviewed BLS12-381 Poseidon contract is published, or if someone finds a weakness in the constants.
