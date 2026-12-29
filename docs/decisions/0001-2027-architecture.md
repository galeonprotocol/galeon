# 0001 — Galeon 2027 architecture

- Status: **Accepted** on 17 Dec 2026 (18 Dec UTC) in [#29](https://github.com/galeonprotocol/galeon/pull/29). The design is decided. Nothing in it is deployed or audited.
- Date: 16 Dec 2026, first drafted on 4 Dec 2026. Updated on 18 Dec 2026 with the decisions of 17 Dec, the setup and review route, and the work items
- Issue and review: [#25](https://github.com/galeonprotocol/galeon/issues/25) and [#29](https://github.com/galeonprotocol/galeon/pull/29). Feasibility runs: [#26](https://github.com/galeonprotocol/galeon/issues/26), [#27](https://github.com/galeonprotocol/galeon/issues/27) and [#28](https://github.com/galeonprotocol/galeon/issues/28)
- Supersedes: nothing
- Superseded in part by: [0003](0003-settings-and-upgrades.md), once accepted, on upgrades, on what roles can do and on a vault's fixed operations

## Evidence index

| What this record shows                                                   | Where                                                                  |
| ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Batching, `multiWithdraw`, `mergeDeposit` and upstream versions compared | Decisions 1 and 3                                                      |
| Repeated receipts and partial withdrawals kept                           | Decision 3 and the note format run                                     |
| Upstream source and commit                                               | Decision 1                                                             |
| Primary network, with native USDC addresses                              | Decision 4                                                             |
| Proof system, prover and key setup                                       | Decision 8, and Setup and independent review                           |
| Feasibility runs that anyone can repeat                                  | Feasibility runs, and [`research/2027`](../../research/2027/README.md) |
| Review route for the adapted circuits and new contracts                  | Setup and independent review                                           |
| Plan against capacity, with the cut order                                | Work items                                                             |
| Risk register                                                            | Risks                                                                  |
| Licence                                                                  | Decision 9 and [`LICENSING.md`](../../LICENSING.md)                    |

## Context

The 2025 prototype combined stealth receive addresses (EIP-5564 and EIP-6538) with a fork of the Privacy Pools v1 contracts and a custom merge-deposit circuit, deployed on Mantle. It was built in a hackathon and has not been audited.

The next version has to keep repeated receipts and practical partial withdrawals, recover a wallet from its seed phrase alone, ship under an open licence, and run on testnet before any real funds.

## Summary

| Question          | Decision                                                                                   |
| ----------------- | ------------------------------------------------------------------------------------------ |
| Upstream version  | Privacy Pools v2 circuit logic, with our own contracts                                     |
| Multipayment path | One deposit per payment and one proof per note. Change stays in the pool. No merge circuit |
| Primary network   | Base with native USDC. Arbitrum One is the fallback                                        |
| Proof system      | BLS12-381, never BN254. Each vault version can use a different one                         |
| First test vault  | Groth16. Groth16 or PLONK for later vaults waits for the phone run                         |

## Decisions

### 1. Upstream version

| Option                                          | Assessment                                                                                                                                                                                                                                                                 |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Stay on Privacy Pools v1                        | Rejected. Its contracts are openly licensed and upstream had them audited, but value can't move between owners inside the pool, and a proof spends one note.                                                                                                               |
| Deploy the Privacy Pools v2 contracts ourselves | Rejected. Their [BUSL-1.1 licence](https://github.com/0xbow-io/privacy-pools-v2-monorepo/blob/v1.0.2/packages/contracts/LICENSE) doesn't allow a separate production deployment without 0xbow's authorisation, and the published circuits and keys use BN254 (decision 8). |
| Build an app on 0xbow's own v2 deployment       | Not chosen. The licence allows it, and people would share a larger pool. But it runs on BN254 today, and upgrades and deposit approval would depend on another operator.                                                                                                   |
| **v2 circuit logic with our own contracts**     | **Chosen.** The rules are already written and public. The cost is new contracts, with no audited base, and new keys.                                                                                                                                                       |

Galeon builds on the **circuit logic of Privacy Pools v2** by 0xbow, tag `v1.0.2` (commit [`1ee57b03`](https://github.com/0xbow-io/privacy-pools-v2-monorepo/commit/1ee57b03)), **moved from the BN254 curve to BLS12-381** (decision 8). The rules the circuits enforce stay the same. The hash constants, proving keys and verifiers change, so the published ceremony keys can't be used.

### 2. Contracts

Galeon writes **its own pool contracts** from the circuits. BUSL-1.1 does not fit an open-source release. The v2 circuits are GPL-3.0-or-later.

- **One vault per version.** Each has its own proof system, key registry, user keys and cap. None can be upgraded, not even on testnet. A new proof system means a new vault, and users move when they choose.
- **No role can add a verifier or move funds.**
- **A permanent off switch for proofs,** held by several signers. It can't be undone.
- **An exit without proofs,** open only after that switch. The owner reveals the note, the contract checks the hashes and pays that owner, once.
- **A temporary pause.** One guardian key can pause everything, exits included, for a few days. The pause expires by itself and has a cooldown.

### 3. Multipayment path

A person who is paid many times has to collect every payment and withdraw any part of the total.

| Option                                                        | Assessment                                                                                                                                                         |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Batching: several withdrawal proofs in one transaction        | Not in the first version. Upstream v1.3.0 and v2 both offer it. It saves transactions, not proving time, and shows the number of notes and their amounts together. |
| `multiWithdraw`: one custom circuit that spends several notes | Rejected. An early version was never finished or deployed, and v2 already has circuits with several inputs.                                                        |
| `mergeDeposit`: each new payment joins the previous balance   | Rejected. It needs a custom circuit outside a public ceremony and forces payments into a strict sequence, where one failure blocks the next.                       |
| **v2 circuits: one note per payment, and one proof per note** | **Chosen.** Payments stay independent and no custom circuit is needed. The cost is one proof for each note spent.                                                  |

How it works:

- Each payment is deposited on its own, in any order. If one fails, the others are not affected.
- Withdrawals use a single-input proof per note. A two-input proof is used only where the device has shown it can run it. On a laptop with the original BN254 circuits, it took about 1.3 times as long as a single-input proof. This has to be measured again on BLS12-381.
- Partial withdrawals keep the change inside the pool.

### 4. Network

**Base, with native USDC, is the primary network.** Cashing out to pesos has not been tested yet. That test comes before any pilot. All components read the network from one chain profile, so a second network is configuration. Arbitrum One is the fallback.

Native USDC, as [Circle lists it](https://developers.circle.com/stablecoins/usdc-contract-addresses) on 18 Dec 2026: Base `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`, Base Sepolia (testnet) `0x036CbD53842c5426634e7929541eC2318f3dCF7e` and Arbitrum One `0xaf88d065e77c8cC2239327C5EDb3A432268e5831`.

Reasons, from data we read on 4 Dec 2026:

- A relayed withdrawal of 589,000 gas, the size measured on the prototype, costs about $0.006 on Base and $0.018 on Arbitrum. That counts execution only, at 0.00624 and 0.02 gwei and with ETH at $1,551. The BLS12-381 figure will come from the minimal vault ([#27](https://github.com/galeonprotocol/galeon/issues/27)).
- Native USDC supply is 4.14 billion on Base and 2.11 billion on Arbitrum, read from the token contracts.
- More peso off-ramps in Colombia are reported to accept USDC on Base. At least one exchange lists both networks. Most of this comes from secondary sources, which is why the cash-out has to be tested.

Costs we accept:

- Base stopped producing blocks twice in June 2026, for about 116 and 20 minutes according to press reports. We found no report of a halt on Arbitrum One in 2026, though it [had one in December 2023](https://dedaub.com/blog/arbitrum-sequencer-outage/). The wallet and relayer queue and retry during a halt and tell the user.
- Base can be upgraded with no delay once two parties approve it, [according to ETHBEAT](https://ethbeat.org/layer2s/projects/base). [Arbitrum](https://ethbeat.org/layer2s/projects/arbitrum) has a delay, except for upgrades by its Security Council.

### 5. Keys and recovery

One BIP-39 seed phrase is the only key root. No key is derived from a wallet signature. A wallet must be recoverable from the seed alone. Each vault version uses separate keys, so revealing a note in one vault does not expose another. Exact derivation paths and the starting block for a restore go in the interface document.

### 6. Phase 1 scope

Testnet only. The first alpha enables three operations: deposit, single-input withdrawal and the public exit (ragequit). Each vault's operations are fixed when it is deployed, so adding a proof shape, such as the two-input one, means a new vault version.

**Updated 17 Dec 2026.** To avoid a second registration for everyone, the candidate vault for Q2 also enables the two-input withdrawal and a five-output payment, used for payroll (four payees and the change). The wallet uses the two-input proof only once the phone run shows a device can run it, and makes two single-input proofs otherwise. The first test vault keeps the three operations above.

### 7. The Mantle prototype

The Mantle deployment stays as an experimental prototype. It is not maintained, and nothing is migrated from it. Its source is preserved at the tag [`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1) and has been removed from `main`. The old merge-deposit circuit is excluded from any reviewed release; its files, including `mergeDeposit_final.zkey`, belong to the 2025 prototype only, and the new system uses none of them.

**What carries over from 2025.** No prototype code runs in the 2027 system except the stealth library, which is being reworked to match the ERC-5564 reference and derive keys from the seed only. The ideas carry over:

- **Ports**, named links for receiving payments, lead to the 2027 receive links.
- **Shipwreck**, the prototype's compliance reports, is the starting point for selective disclosure to auditors.
- **Merge-on-deposit** addressed many small payments to one person. The problem stays open in the 2027 design work, with a different approach.
- **Receipt anchoring** points toward a pool that commits to a complete, ordered record of payments, so that missing records can be detected.
- **The deployment itself** showed that a small team can ship stealth payments and a privacy pool end to end.

### 8. Proof system

On 6 Dec 2026 the Ethereum Foundation [warned](https://blog.ethereum.org/2026/12/06/bn254-security-warning) that BN254 "should now be treated as insecure, including against classical, non-quantum attackers". The published v2 circuits and keys use it. No practical attack has been published. The risk is forged withdrawals, not exposed payments.

| Option                                 | Assessment                                                                                                                                                              |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Start on BN254 and replace it later    | Rejected. It builds on a curve with a known warning, and the integration work would be done twice.                                                                      |
| Wait for upstream                      | Not chosen. 0xbow [says](https://x.com/0xbowio/status/2129629596723151160) it is moving v2 to stronger cryptography. We found no curve, date or code as of 15 Dec 2026. |
| **Move the circuits to BLS12-381 now** | **Chosen.** It needs adapted circuits and hash constants, new keys, and an independent review.                                                                          |
| Start with hash-based proofs           | Later. We found no private, reviewed option that runs on a phone and can be checked affordably on Base.                                                                 |

**From this decision on, BN254 is not used in the new system, not even for tests.** The note format check first ran on BN254 and has been repeated on BLS12-381. BLS12-381 is not a permanent answer either. It does not resist quantum computers, and [a migration guide](https://blog.zksecurity.xyz/posts/migrating-from-bn254/) also notes doubts about its long-term margin against classical attackers. That guide calls it acceptable in the immediate term and urges planning a larger migration. So the proof system has to be replaceable from the first version, and decision 2 is built around that.

The [BLS12-381 precompile](https://eips.ethereum.org/EIPS/eip-2537) answered on Base and Arbitrum, mainnet and testnet, on 15 Dec 2026.

**Groth16 or PLONK.** Groth16 proves faster but needs a public key ceremony for our circuits. PLONK can reuse an existing public setup, once its terms of use are confirmed, but was about 20 times slower in JavaScript on a laptop. The phone run decides. The circuits, hashes and note format are shared by both.

**Updated 17 Dec 2026: Groth16 for the first test vault.** It is the faster prover, and the wallet already uses it. The choice for later vaults, including the Q2 candidate, still waits for the phone run. Switching later changes the keys and verifiers, not the note format, because both systems share the circuits and hashes.

**Prover in the browser (17 Dec 2026).** The wallet proves with [arkworks](https://github.com/arkworks-rs/groth16) compiled to WebAssembly on four threads wherever the page can be isolated with the `Document-Isolation-Policy` header (Chrome 137 and later on desktop, 146 and later on Android). Everywhere else, including Safari, Firefox and in-app browsers, it uses snarkjs in workers. Both sit behind one interface. On a 3 GB Android emulator with slowed cores, a single-input withdrawal took 7.5 s with arkworks and 10.5 s with snarkjs (median of six), with peak memory of 186 MiB and 402 MiB. These emulator runs are internal measurements whose scripts are not yet published; the phone run ([#28](https://github.com/galeonprotocol/galeon/issues/28)) will publish its own. The isolation header kept wallet popups and embedded frames working, where the older COOP/COEP headers broke them. The phone run confirms or reverses this choice.

### 9. Licence

New Galeon software is **GPL-3.0-or-later**, because the circuits and snarkjs are GPL. Documentation and designs are CC BY 4.0. The 2025 prototype keeps the licences it was published with, and third-party code keeps its own. [`LICENSING.md`](../../LICENSING.md) lists each part.

## Setup and independent review

- **Keys.** The test vaults use disposable Groth16 keys made for testing. None of them goes into a reviewed release. Before any release that holds real value, the keys come from a public multi-party setup, planned and costed once the phone run settles Groth16 or PLONK. With PLONK, an existing public setup can be reused once its terms are confirmed.
- **Review route.** The adapted circuits, their hash constants and the new contracts get an independent security and privacy review before any real funds. We request reviewer quotes on a written scope in January and February 2027, and the review starts in Q2 2027.
- **Circuit findings.** We have no review findings on the adapted circuits yet. Upstream audits were of BN254 builds at other commits, so none covers the BLS12-381 adaptation or its constants. The circuits use only circomlib templates that hold on any field (`Num2Bits` up to 160 bits, `LessEqThan` up to 128 bits, `IsZero`, multiplexers and Poseidon), and none of the templates that assume BN254's field size (`Num2Bits_strict`, `AliasCheck`, `CompConstant`, `Sign`). The review scope includes this check.

## Feasibility runs

None of these runs used a vault contract, a public network, a phone or real funds. The verifier contracts ran on a local test chain. The scripts, commands and source pins are in [`research/2027`](../../research/2027/README.md).

### Completed from 15 to 17 Dec 2026

**Note format ([#26](https://github.com/galeonprotocol/galeon/issues/26)).** Node 22.20.0 and snarkjs 0.8.0 on a Mac, with synthetic data, the BLS12-381 circuits and Groth16 proofs. All 66 checks passed on 16 Dec 2026:

- two separate deposits of equal value, then two partial withdrawals with change;
- a wallet restored from the seed phrase in a fresh process, which then produced a valid proof to spend the remaining change;
- proof of where a withdrawal came from, checked by a separate verifier process that shares the hashing and log code before and after the restore;
- altered proofs, wrong recipients, missing history and tampered messages rejected;
- different owners and keys for each vault version, from the same seed phrase;
- a wallet that sets aside envelopes it can't use and restores the rest.

Proof of source covers funds the same owner deposited. Payments received inside the pool return "unsupported".

This tests the wallet format against simulated transactions. The format is frozen only once the contract interface is agreed.

**BLS12-381 proofs.** Deposit, single-input withdrawal and public exit all produced valid proofs with both systems, and local verifiers rejected altered ones. Figures are for the single-input withdrawal on an M4 Max laptop:

|                              | Groth16     | PLONK       |
| ---------------------------- | ----------- | ----------- |
| Proving in JavaScript (Node) | 0.63 s      | 13.51 s     |
| Proving with a native prover | 0.14 s      | 0.46 s      |
| Proving key                  | 25.8 MB     | 175.1 MB    |
| Local verifier transaction   | 272,350 gas | 331,818 gas |

The Groth16 keys were disposable, used only for these measurements, and are not part of the design. PLONK used [Midnight's public setup](https://github.com/midnightntwrk/midnight-trusted-setup).

**Full wallet run ([#62](https://github.com/galeonprotocol/galeon/pull/62)), 17 Dec 2026.** One wallet makes two deposits and a partial withdrawal, then is lost. A second process gets only the recovery phrase and the public events, restores the notes and balance, spends a note and makes a public exit. Every step uses a real Groth16 proof accepted by the generated verifier on a local Anvil chain, and altered, reused and redirected proofs are refused. The vault is simulated in JavaScript and no USDC moves. Commands are in [`research/2027`](../../research/2027/README.md#full-wallet-run).

**Exit without proofs.** A JavaScript model, with no contract, paid each note to its owner once, whoever submits the request. It refused altered, repeated and already spent notes.

### Not done yet

| Run                     | What it will show                                                                                                                       | Issue                                                     |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Phone proving           | Target 9 Jan 2027. Two Android phones (3 GB and 4 GB RAM), both proof systems, five proofs in a row; pass mark written before measuring | [#28](https://github.com/galeonprotocol/galeon/issues/28) |
| Minimal vault on a fork | Target 9 Jan 2027. Deposit, single-input withdrawal and public exit with the BLS12-381 circuits                                         | [#27](https://github.com/galeonprotocol/galeon/issues/27) |
| Peso cash-out           | A small USDC transfer on Base to a Colombian exchange, paid out in pesos. Required before any pilot, not for this decision              | To be opened                                              |
| Migration drill         | Notes moved between two vaults with different proof systems, then one vault closed and exited without proofs                            | To be opened                                              |

## Work items

Estimates written on 18 Dec 2026 from the specification and the earlier plan. None is measured. Capacity from 18 Dec 2026 to late May 2027: about 23 weeks for two developers is 46 dev-weeks, minus about 4 for the holidays, minus about 30% for workshops, reporting and tester sessions, which leaves **about 29 dev-weeks** of build.

| #   | Item                                                                                                                                             | Role      | Dev-weeks | When                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | --------: | ------------------- |
| 1   | First test vault on a fork: deposit, single-input withdrawal, public exit ([#27](https://github.com/galeonprotocol/galeon/issues/27))            | Contracts |       1.5 | Dec–Jan             |
| 2   | Q2 vault with the five operations in decision 6, key registry with rotation, pause, switch-off, exit without proofs, events, summary read, tests | Contracts |         5 | Jan–Mar             |
| 3   | Verifiers and test keys for every shape                                                                                                          | Both      |         1 | Jan                 |
| 4   | Relayer and gas sponsor                                                                                                                          | Contracts |         2 | Feb–Mar             |
| 5   | Deposit-approval service and its public log                                                                                                      | Contracts |         2 | Feb–Apr             |
| 6   | Indexer and snapshots                                                                                                                            | Wallet    |       1.5 | Feb–Mar             |
| 7   | Wallet core to production: restore, sync, key reads, artifact cache                                                                              | Wallet    |         3 | Dec–Feb             |
| 8   | Prover: input checks, fallback, tests                                                                                                            | Wallet    |       1.5 | Jan                 |
| 9   | Phone run and baseline ([#28](https://github.com/galeonprotocol/galeon/issues/28))                                                               | Wallet    |         1 | Dec–Jan             |
| 10  | Web app alpha: onboarding, receive, withdraw, recovery card, warnings, install, Spanish and English                                              | Wallet    |         4 | Jan–Mar             |
| 11  | Stealth receive alignment and test vectors                                                                                                       | Wallet    |         1 | Jan                 |
| 12  | Scripted payroll run with five outputs                                                                                                           | Wallet    |         1 | Mar                 |
| 13  | Completed-withdrawal proof: demonstrator, then verifier                                                                                          | Wallet    |         2 | Feb–Mar             |
| 14  | Release hygiene: legacy clean-up, release signing, CI, docs                                                                                      | Contracts |       1.5 | Jan–Feb             |
| 15  | Acceptance run, coverage, licence inventory, reviewer handoff                                                                                    | Both      |         2 | Apr–May             |
|     | **Core subtotal**                                                                                                                                |           |    **30** |                     |
| 16  | NGO console                                                                                                                                      | Both      |       1.5 | Mar–Apr             |
| 17  | Extra officer roles                                                                                                                              | Contracts |         1 | Apr                 |
| 18  | Receive-card SDK                                                                                                                                 | Wallet    |       0.5 | Apr                 |
| 19  | Two-input withdrawal in the wallet                                                                                                               | Wallet    |       0.5 | After the phone run |
| 20  | Assisted recovery                                                                                                                                | Both      |       2.5 | Mar–May             |
|     | **Total**                                                                                                                                        |           |    **36** |                     |

The core is about 1 dev-week over capacity, within the error of these estimates, and the full list about 7. If time runs short, items are cut in this order: 16, 17, 18, 19, then 20. Seed-only recovery is part of the core and is never cut. If the core still overruns after these cuts, we report the slip and its effect on dates rather than cut core items silently.

## Risks

| Risk                                                                                                                  | Response                                                                                                          |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Every contract is new, with no audited base                                                                           | Independent review before any real funds                                                                          |
| The adapted circuits and hash constants have no independent review                                                    | Included in the review scope; test assets only until it is done                                                   |
| Forged notes created before proofs are switched off can't be told apart from real ones, so a vault could end up short | A low cap per vault, monitoring, the temporary pause and the permanent switch. Exits are first come, first served |
| The exit without proofs reveals that owner's past spending in that vault                                              | Emergency use only, explained in the wallet; separate keys per vault                                              |
| Moving to a new vault can be linked by amount and timing                                                              | The wallet explains it before the user moves                                                                      |
| A wrong or stolen guardian key can block exits during a pause, and again after each cooldown                          | Short pause, automatic expiry and a cooldown                                                                      |
| The signers switch proofs off by mistake or under pressure. It can't be undone                                        | Several signers are needed. Owners can still exit without proofs                                                  |
| The deposit-approval service delays or withdraws an approval, which blocks normal withdrawals                         | The public exit doesn't need its approval                                                                         |
| The issuer freezes the vault's USDC, which would stop every exit                                                      | We can't prevent it. A low cap per vault, and users are told                                                      |
| A small pool hides little                                                                                             | The wallet says so, and we don't promise a privacy level we haven't measured                                      |
| BLS12-381 may weaken sooner than expected, and does not resist quantum computers                                      | Replaceable proof system, regular reassessment, hash-based proofs as the long-term direction                      |
| Phone proving is not yet measured                                                                                     | Two provers behind one interface, chosen by browser support; a native prover can replace them                     |
| Tree capacity is fixed by the circuits (4,194,304 state leaves; 262,144 approved deposits; 262,144 owners)            | Limits are published, and the contracts refuse inserts past them                                                  |
| Whether peso off-ramps accept USDC that comes from a pool contract is unknown                                         | Tested before any pilot with real users                                                                           |
| The plan exceeds capacity                                                                                             | Cut order in Work items; seed-only recovery is never cut                                                          |
| Network halts                                                                                                         | Queue and retry in the wallet and relayer; the chain profile keeps a second network ready                         |

## Not decided here

- Groth16 or PLONK for later vaults (decision 8). The first test vault uses Groth16.
- The length of the temporary pause and its cooldown.
- Other limits and thresholds. These are set in the interface document.

## When to revisit

A change to any of these decisions gets a new record that supersedes this one. We reopen it if:

- the phones can't run the single-input proof with either system;
- the minimal vault shows that a BLS12-381 withdrawal costs much more than estimated;
- the peso cash-out fails on Base and works on Arbitrum;
- someone publishes a practical weakness in BLS12-381, or in the hash constants we use.
