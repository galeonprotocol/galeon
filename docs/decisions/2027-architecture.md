# Decision record: Galeon 2027 architecture

- Status: **Draft, proposed.** The proof system and vault design (decisions 1, 2 and 8) are still in review.
- Date: 4 Dec 2026, updated 15 Dec 2026. Target for the final version: 19 Dec 2026.
- Tracking: [#25](https://github.com/galeonprotocol/galeon/issues/25) (this record), [#26](https://github.com/galeonprotocol/galeon/issues/26), [#27](https://github.com/galeonprotocol/galeon/issues/27) and [#28](https://github.com/galeonprotocol/galeon/issues/28) (feasibility runs)

## Context

The 2025 prototype combined stealth receive addresses (EIP-5564 and EIP-6538) with a fork of the Privacy Pools v1 contracts and a custom merge-deposit circuit, deployed on Mantle. It was built in a hackathon and has not been audited.

The next version has to keep repeated receipts and practical partial withdrawals, recover a wallet from its seed phrase alone, ship under an open licence, and run on testnet before any real funds.

## Decisions

### 1. Upstream version

Galeon builds on the **circuit logic of Privacy Pools v2** by 0xbow, tag `v1.0.2` (commit `1ee57b03`), **moved from the BN254 curve to BLS12-381** (decision 8). The rules the circuits enforce stay the same. The hash constants, proving keys and verifiers change, so the published ceremony keys can't be used.

v2 lets value move between owners inside the pool and lets one proof spend two notes.

### 2. Contracts

Galeon writes **its own pool contracts** from the circuits. The upstream v2 contracts are licensed BUSL-1.1, which does not fit an open-source release. The circuits are GPL-3.0-or-later and the SDK is MIT.

- **One vault per version.** Each has its own proof system, key registry, user keys and cap. None can be upgraded, not even on testnet. A new proof system means a new vault, and users move when they choose.
- **No role can add a verifier or move funds.**
- **A permanent off switch for proofs,** held by several signers. It can't be undone.
- **An exit without proofs,** open only after that switch. The owner reveals the note, the contract checks the hashes and pays that owner, once.
- **A temporary pause.** One guardian key can pause everything, exits included, for a few days. The pause expires by itself and has a cooldown.

### 3. Multipayment path

We compared four options: batching several proofs in one transaction, a multi-withdraw call, the prototype's merge-deposit circuit, and the v2 circuits.

Chosen:

- Each payment is deposited on its own, in any order. A failed or abandoned run loses nothing.
- Withdrawals use a single-input proof per note. A two-input proof is used only where the device has shown it can run it. On a laptop with the original BN254 circuits, it took 13.0 s against 9.8 s (M1 Pro, one thread). This has to be measured again on BLS12-381.
- Partial withdrawals keep the change inside the pool.
- No merge circuit. It needed a custom circuit outside a public ceremony and forced payments into a strict sequence.

### 4. Network

**Base, with native USDC, is the primary network.** Cashing out to pesos has not been tested yet. That test comes before any pilot. All components read the network from one chain profile, so a second network is configuration. Arbitrum One is the fallback.

Reasons, from network data on 4 Dec 2026:

- About $0.006 per proof transaction on Base, against about $0.018 on Arbitrum. Calculated for BN254 proofs, to be updated for BLS12-381.
- Larger native USDC supply.
- More peso off-ramp listings in Colombia.

Costs we accept:

- Base had two sequencer halts in June 2026, so the wallet and relayer queue and retry during a halt and tell the user.
- Base chain upgrades take effect with no delay.

### 5. Keys and recovery

One BIP-39 seed phrase is the only key root. No key is derived from a wallet signature. A wallet must be recoverable from the seed alone. Each vault version uses separate keys, so revealing a note in one vault does not expose another. Exact derivation paths and the starting block for a restore go in the interface document.

### 6. Phase 1 scope

Testnet only. The first alpha enables three operations: deposit, single-input withdrawal and the public exit (ragequit). Other proof shapes come later.

### 7. The Mantle prototype

The Mantle deployment stays as an experimental prototype. It is not maintained, and nothing is migrated from it. The old merge-deposit circuit is excluded from any reviewed release.

### 8. Proof system

On 6 Dec 2026 the Ethereum Foundation [warned](https://blog.ethereum.org/2026/12/06/bn254-security-warning) that BN254 "should now be treated as insecure, including against classical, non-quantum attackers". The published v2 circuits and keys use it. No practical attack has been published. The risk is forged withdrawals, not exposed payments.

| Option                                 | Assessment                                                                                                                                                                                                                |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start on BN254 and replace it later    | Rejected. It builds on a curve with a known warning, and the integration work would be done twice.                                                                                                                        |
| Wait for upstream                      | Not chosen. 0xbow [says](https://x.com/0xbowio/status/2129629596723151160) it is moving v2 to stronger cryptography. We found no curve, date or code as of 15 Dec 2026. We would still share the work if the plans match. |
| **Move the circuits to BLS12-381 now** | **Chosen.** It needs adapted circuits and hash constants, new keys, and an independent review.                                                                                                                            |
| Start with hash-based proofs           | Later. We found no private, reviewed option that runs on a phone and can be checked affordably on Base.                                                                                                                   |

**From this decision on, BN254 is not used in the new system, not even for tests.** The earlier BN254 results below will be repeated. BLS12-381 is not a permanent answer either: it does not resist quantum computers, and reviewers of similar migrations [describe](https://blog.zksecurity.xyz/posts/migrating-from-bn254/) it as acceptable for the immediate term, and urge planning a larger migration. So the proof system has to be replaceable from the first version, and decision 2 is built around that.

The [BLS12-381 precompile](https://eips.ethereum.org/EIPS/eip-2537) answered on Base and Arbitrum, mainnet and testnet, on 15 Dec 2026.

**Still open: Groth16 or PLONK.** Groth16 proves faster but needs a public key ceremony for our circuits. PLONK can reuse an existing public setup, once its terms of use are confirmed, but was about 20 times slower in JavaScript on a laptop. The phone run decides. The circuits, hashes and note format are shared by both.

### 9. Licence

New Galeon software is **GPL-3.0-or-later**, because the circuits and the prover we build on are GPL. Documentation and designs are CC BY 4.0. The 2025 prototype keeps the licences it was published with, and third-party code keeps its own. [`LICENSING.md`](../../LICENSING.md) lists each part.

## Feasibility runs

None of these runs used a vault contract, a public network, a phone or real funds. The verifier contracts ran on a local test chain. The scripts and exact commands will be published with the final version of this record.

### Completed on 15 Dec 2026

**Note format ([#26](https://github.com/galeonprotocol/galeon/issues/26)).** Node 22.20.0 and snarkjs 0.8.0 on a Mac, with synthetic data and the original BN254 circuits. All 62 checks passed in 10.2 s:

- two separate deposits of equal value, then two partial withdrawals with change;
- a wallet restored from the seed phrase in a fresh process, which then produced a valid proof to spend the remaining change;
- proof of where a withdrawal came from, checked by a separate verifier program before and after the restore;
- altered proofs, wrong recipients, missing history and tampered messages rejected.

Proof of source covers funds the same owner deposited. Payments received inside the pool return "unsupported".

This tests the wallet format, which must be run again with the BLS12-381 circuits before it is frozen.

**BLS12-381 proofs.** Deposit, single-input withdrawal and public exit all produced valid proofs with both systems, and local verifiers rejected altered ones. Figures are for the single-input withdrawal on an M4 Max laptop:

|                              | Groth16     | PLONK                                               |
| ---------------------------- | ----------- | --------------------------------------------------- |
| Proving in JavaScript (Node) | 0.68 s      | 13.65 s                                             |
| Proving with a native prover | 0.14 s      | 0.46 s                                              |
| Proving key                  | 25.8 MB     | 175.1 MB (6.7 MB with our experimental compression) |
| Local verifier transaction   | 272,338 gas | 327,682 gas                                         |

The Groth16 keys were disposable, used only for these measurements, and are not part of the design. PLONK used [Midnight's public setup](https://github.com/midnightntwrk/midnight-trusted-setup).

**Exit without proofs.** A JavaScript model, with no contract, paid each note to its owner once, even when someone else submitted a copied request. It refused altered, repeated and already spent notes.

### Not done yet

| Run                     | What it will show                                                                                                          | Issue                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Phone proving           | Two Android phones (3 GB and 4 GB RAM), both proof systems, five proofs in a row; pass mark written before measuring       | [#28](https://github.com/galeonprotocol/galeon/issues/28) |
| Minimal vault on a fork | Deposit, single-input withdrawal and public exit with the BLS12-381 circuits                                               | [#27](https://github.com/galeonprotocol/galeon/issues/27) |
| Peso cash-out           | A small USDC transfer on Base to a Colombian exchange, paid out in pesos. Required before any pilot, not for this decision | [#25](https://github.com/galeonprotocol/galeon/issues/25) |
| Migration drill         | Notes moved between two vaults with different proof systems, then one vault closed and exited without proofs               | To be opened                                              |

## Risks

| Risk                                                                                                                  | Response                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Every contract is new, with no audited base                                                                           | Independent review before any real funds                                                                          |
| The adapted circuits and hash constants have no independent review                                                    | Included in the review scope; test assets only until it is done                                                   |
| Forged notes created before proofs are switched off can't be told apart from real ones, so a vault could end up short | A low cap per vault, monitoring, the temporary pause and the permanent switch. Exits are first come, first served |
| The exit without proofs reveals that owner's past spending in that vault                                              | Emergency use only, explained in the wallet; separate keys per vault                                              |
| Moving to a new vault can be linked by amount and timing                                                              | The wallet explains it before the user moves                                                                      |
| A wrong or stolen guardian key can block exits for the length of a pause                                              | Short pause, automatic expiry and a cooldown                                                                      |
| BLS12-381 may weaken sooner than expected, and does not resist quantum computers                                      | Replaceable proof system, regular reassessment, hash-based proofs as the long-term direction                      |
| Phone proving is not yet measured                                                                                     | Proving behind one interface, so a native prover can replace it                                                   |
| Tree capacity is fixed by the circuits (4,194,304 state leaves; 262,144 approved deposits; 262,144 owners)            | Limits are published, and the contracts refuse inserts past them                                                  |
| Whether peso off-ramps accept USDC that comes from a pool contract is unknown                                         | Tested before any pilot with real users                                                                           |
| Network halts                                                                                                         | Queue and retry in the wallet and relayer; the chain profile keeps a second network ready                         |

## Not decided here

- Groth16 or PLONK (decision 8).
- The length of the temporary pause and its cooldown.
- Other limits and thresholds. These are set in the interface document.
