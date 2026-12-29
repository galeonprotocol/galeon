# QA plan

What is tested in each part of Galeon, how, where it runs and what is still missing. It describes `main` on 29 December 2026. Nothing in the 2027 build has been audited or deployed.

## Test matrix

| Component          | What is tested                                                                                                                                                                                    | How                                                                                                                                                                      | CI job                      |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `wallet-core`      | Keys, notes, envelopes, scan, two-source restore, history checks, public exits, circuit inputs, proof contexts and registration signatures                                                        | Vitest, with fixed values and altered events and envelopes                                                                                                               | Test Wallet Core Package    |
| `stealth`          | Addresses, scanning, seed keys, meta-addresses and invalid input                                                                                                                                  | Vitest, 200 vectors from the ScopeLift SDK and property-based tests                                                                                                      | Test Stealth Package        |
| `circuits`         | Committed verification keys, the circuit build, and the check that refuses altered setup files                                                                                                    | Vitest with real proofs, valid and altered                                                                                                                               | Test Circuits Package       |
| `circuits`, keys   | The published proving keys, against the pinned sources and the committed keys                                                                                                                     | `check` and `test:keys`                                                                                                                                                  | Test vault keys (see below) |
| `prover`           | Both engines, damaged files, slow downloads, bad input, and the change to snarkjs when arkworks fails                                                                                             | Rust tests, Vitest and a run in Chrome, with real proofs, valid and altered                                                                                              | Test Prover Package         |
| `app`              | Receiving and withdrawing, lost answers, no connection, stale proofs, altered calls, a node that lies or fails, that nobody is paid twice, both languages, and that no secret is stored or logged | Vitest and a run through the screens in Chrome, with real proofs against a simulated vault, also behind a simulated node and with answers dropped, delayed and reordered | Test App                    |
| `relay`            | The list of allowed calls, limits in total and by client, paying once, reverted calls, shutdown, and what it logs                                                                                 | Vitest, and end-to-end runs on a local chain with the real EntryPoint, a bundler and a mock paymaster                                                                    | Test Relay                  |
| `site`             | The font download and its hashes. The pages are type-checked and built                                                                                                                            | Node's test runner and `next build`                                                                                                                                      | Test Site, Typecheck        |
| Repository scripts | The CI gate, coverage report, proof checks, provenance check and secret scan                                                                                                                      | `node --test scripts/*.test.mjs`                                                                                                                                         | Repository guards           |
| Contracts          | Owned by the contract workspace, which is written separately ([CONTRIBUTING.md](../CONTRIBUTING.md#isolated-checkout)). Not described here                                                        |                                                                                                                                                                          |                             |

Each package's README has the commands to run its tests and what they need.

## How CI runs it

[`ci.yml`](../.github/workflows/ci.yml) runs every job on each pull request into `main` and each push to `main`. It also lints, checks formatting, type-checks and builds the workspaces. `CI gate` passes only if every job passes, so a skipped or cancelled job fails it.

[`circuit-keys.yml`](../.github/workflows/circuit-keys.yml) runs the `Test vault keys` job on pull requests that change `packages/circuits` or the workflow, and by hand. It is outside the gate.

## Line coverage

From the CI run on `main` at [`8a74976`](https://github.com/galeonprotocol/galeon/actions/runs/52610032528), 29 December 2026. Each number is in the job summary and in the log of the job's `test:coverage` step, which needs a GitHub sign-in.

| Package            | Lines        | Left out of the number                                                                                      | Command                                           |
| ------------------ | ------------ | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `stealth`          | 100%         | Nothing                                                                                                     | `pnpm --filter @galeon/stealth test:coverage`     |
| `circuits`         | 100%         | The command-line scripts in `scripts/`                                                                      | `pnpm --filter @galeon/circuits test:coverage`    |
| `app`              | 99.84%       | The screens (`src/ui`, `src/main.tsx`) and `src/demo/demo.ts`, which the Chrome run covers, and the scripts | `pnpm --filter @galeon/app test:coverage`         |
| `prover`           | 99.49%       | The Rust code and `src/worker.ts`                                                                           | `pnpm --filter @galeon/prover test:coverage`      |
| `wallet-core`      | 98.33%       | Nothing                                                                                                     | `pnpm --filter @galeon/wallet-core test:coverage` |
| `relay`            | 98.02%       | Nothing                                                                                                     | `pnpm --filter @galeon/relay test:coverage`       |
| `site`             | Not measured | It has no coverage suite                                                                                    |                                                   |
| Repository scripts | Not measured | They have no coverage suite                                                                                 |                                                   |

On a computer that has run them before, `circuits` shows 97.29%, because its downloads are already in `.work/downloads` and that code doesn't run.

CI reports coverage without a minimum. The author gives the numbers before and after in the pull request, and they must not drop.

## Not tested yet

- **A deployed vault.** The app's tests use a simulated one, because no vault is deployed and its ABI isn't published.
- **The relay's real services.** It hasn't run on a host, and the test that asks Pimlico for a price is skipped without a key. The app and the relay aren't tested together.
- **Phones in CI.** Proof times on the reference phone were [measured by hand](../packages/prover/README.md#speed-and-memory). [#28](https://github.com/galeonprotocol/galeon/issues/28) lists the phone runs that are left and will set the time budget.
- **Other browsers.** CI runs Chrome only. It tests the path Safari and Firefox take, snarkjs on a page without isolation, but not in those browsers.
- **Site pages.** No test opens them.
- **Accessibility and people.** The app hasn't been tried with a screen reader or with recipients.
- **Large wallets in CI.** The restore of 10,000 payments runs only with `WALLET_LARGE=1`.
- **Withdrawals with five outputs.** `wallet-core` has no inputs for `transact_1x5`, and no test vault circuit exists for it.
- **Research scripts.** The runs in [`research/2027`](../research/2027/README.md) are repeated by hand.
- **Independent review.** No security review of the wallet, app, relay, prover, circuits or hash constants.
