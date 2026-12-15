# Decision record: Galeon 2027 architecture

|          |                                                                                                                                                                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status   | **Draft.** Final when the three feasibility runs below are attached (target 19 Dec 2026).                                                                                                                                                                                   |
| Date     | 4 Dec 2026                                                                                                                                                                                                                                                                  |
| Tracking | [#25](https://github.com/galeonprotocol/galeon/issues/25) (this record), [#26](https://github.com/galeonprotocol/galeon/issues/26), [#27](https://github.com/galeonprotocol/galeon/issues/27), [#28](https://github.com/galeonprotocol/galeon/issues/28) (feasibility runs) |

## Context

The 2025 prototype combined stealth receive addresses (EIP-5564 and EIP-6538) with a fork of the Privacy Pools v1 contracts and a custom merge-deposit circuit, deployed on Mantle. It was built in a hackathon and has not been audited.

The next version has to keep repeated receipts and practical partial withdrawals, recover a wallet from its seed phrase alone, ship under an open licence, and run on testnet before any real funds.

## Decisions

### 1. Upstream version

Galeon builds on the **Privacy Pools v2 circuits** by 0xbow, tag `v1.0.2` (commit `1ee57b03`), **unchanged**, with their published ceremony keys. There is no custom circuit.

v2 lets value move between owners inside the pool and lets one proof spend two notes. On a laptop (M1 Pro, one thread) a two-input proof took 13.0 s against 9.8 s for a single-input proof, so spending two notes costs about 1.3 times one proof, not twice.

### 2. Contracts

Galeon writes **its own pool contracts** from the circuits. The upstream v2 contracts are licensed BUSL-1.1, which does not fit an open-source release. The circuits are GPL-3.0-or-later and the SDK is MIT.

Phase 1 contracts are upgradeable behind a time delay, on testnet only. The first vault that holds real funds will have no upgrade authority: one vault per version, with a cap, and a written path to the next version.

### 3. Multipayment path

We compared four options: batching several proofs in one transaction, a multi-withdraw call, the prototype's merge-deposit circuit, and the v2 circuits.

Chosen:

- Each payment is deposited on its own, in any order. A failed or abandoned run loses nothing.
- Withdrawals use a single-input proof per note. A two-input proof is used only where the device has shown it can run it.
- Partial withdrawals keep the change inside the pool.
- No merge circuit. It needed a custom circuit outside a public ceremony and forced payments into a strict sequence.

### 4. Network

**Base, with native USDC, is the primary network**, pending confirmation in the feasibility runs. All components read the network from one chain profile, so a second network is configuration. Arbitrum One is the fallback.

Reasons, measured on 4 Dec 2026:

- About $0.006 per proof transaction on Base, against about $0.018 on Arbitrum.
- Larger native USDC supply.
- More peso off-ramp listings in Colombia.

Costs we accept:

- Base had two sequencer halts in June 2026, so the wallet and relayer queue and retry during a halt and tell the user.
- Base chain upgrades take effect with no delay.

### 5. Keys and recovery

One BIP-39 seed phrase is the only key root. No key is derived from a wallet signature. A wallet must be recoverable from the seed alone.

### 6. Phase 1 scope

Testnet only. The first alpha enables three operations: deposit, single-input withdrawal and the public exit (ragequit). Other proof shapes come later.

### 7. The Mantle prototype

The Mantle deployment stays as an experimental prototype. It is not maintained, and nothing is migrated from it. The old merge-deposit circuit is excluded from any reviewed release.

### 8. Proof curve (open)

The v2 circuits and keys in decision 1 use the BN254 curve. On 6 Dec 2026 the Ethereum Foundation [warned](https://blog.ethereum.org/2026/12/06/bn254-security-warning) that BN254 "should now be treated as insecure, including against classical, non-quantum attackers", and named Privacy Pools among the systems that use it. No practical attack has been published. The risk is forged withdrawals. It does not expose past payments.

Until this is settled:

- Nothing with real value runs on BN254. Testnet work continues with test assets.
- The verifier, hash constants, proof artifacts and prover stay replaceable, so the curve can change without rewriting the wallet or services.
- The proof evidence gathered on BN254 will not carry over to another curve.

Options:

| Option                                   | What it needs                                                                                                                                                                                          |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Follow the upstream change               | 0xbow [says](https://x.com/0xbowio/status/2129629596723151160) it is moving v2 to stronger cryptography. No curve or date found as of 15 Dec 2026.                                                     |
| Move the circuits to BLS12-381 ourselves | Adapted circuits and hash constants, new keys from a public ceremony, an independent circuit review, and new phone and gas measurements. Decision 1 (unchanged circuits, published keys) would change. |

On 15 Dec 2026 the BLS12-381 pairing precompile ([EIP-2537](https://eips.ethereum.org/EIPS/eip-2537)) answered on Base and Arbitrum, mainnet and testnet, and snarkjs 0.8.0 [exports verifiers for it](https://github.com/iden3/snarkjs/pull/646). Reviewers of the migration [describe](https://blog.zksecurity.xyz/posts/migrating-from-bn254/) BLS12-381 as acceptable for the immediate term, with hash-based proofs as the longer-term direction.

We prefer to follow upstream if its plan is public and reviewed in time. Target for this decision: February 2027.

### 9. Licence

New Galeon software is **GPL-3.0-or-later**, because the circuits and the prover we build on are GPL. Documentation and designs are CC BY 4.0. The 2025 prototype keeps the licences it was published with, and third-party code keeps its own. The change is in review in [#37](https://github.com/galeonprotocol/galeon/pull/37).

## Feasibility runs

Each run will be attached here with its commit, command and results.

| Run                     | What it shows                                                                                                                      | Issue |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----- |
| Note format             | Deposit, partial withdrawal, proof of source and restore on a blank device, on synthetic data                                      | #26   |
| Minimal vault on a fork | Deposit, single-input withdrawal and public exit, with the pinned circuit artifacts                                                | #27   |
| Phone proving           | Two Android phones (3 GB and 4 GB RAM): 1, 2, 4 and 8 threads, all three proofs, five in a row; pass mark written before measuring | #28   |

## Risks

| Risk                                                                                                       | Response                                                                                                |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Every contract is new, with no audited base                                                                | Independent review before any real funds                                                                |
| Phone proving is not yet measured                                                                          | Proving behind one interface, so a native prover can replace it                                         |
| Tree capacity is fixed by the circuits (4,194,304 state leaves; 262,144 approved deposits; 262,144 owners) | Limits are published, and the contracts refuse inserts past them                                        |
| Whether peso off-ramps accept USDC that comes from a pool contract is unknown                              | Tested before any pilot with real users                                                                 |
| Network halts and upgrade keys                                                                             | Queue and retry in the wallet and relayer; the chain profile keeps a second network ready               |
| The BN254 curve used by the circuits should be treated as insecure                                         | Test assets only, replaceable proof components, and a curve decision before any real funds (decision 8) |
| Circuit assurance comes from upstream                                                                      | No independent circuit review by Galeon yet; tracked in the risk register                               |

## Not decided here

- Exact limits and thresholds. These are set in the interface document.
