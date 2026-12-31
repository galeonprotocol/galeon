# QA plan

What is tested in each part of Galeon, how, where it runs and what is still missing. It describes `main` on 30 December 2026, together with the change that prepares the first [launch on a test network](launch-test-network.md). Nothing in the 2027 build has been audited.

## Test matrix

| Component          | What is tested                                                                                                                                                                                                                   | How                                                                                                                                                                          | CI job                      |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| `wallet-core`      | Keys, notes, envelopes, scan, two-source restore, history checks, public exits, circuit inputs, proof contexts and registration signatures                                                                                       | Vitest, with fixed values, altered events and envelopes, and the [vectors shared with the vault](../packages/wallet-core/test/vectors/README.md)                             | Test Wallet Core Package    |
| `stealth`          | Addresses, scanning, seed keys, meta-addresses and invalid input                                                                                                                                                                 | Vitest, 200 vectors from the ScopeLift SDK and property-based tests                                                                                                          | Test Stealth Package        |
| `circuits`         | Committed verification keys, the circuit build, and the check that refuses altered setup files                                                                                                                                   | Vitest with real proofs, valid and altered                                                                                                                                   | Test Circuits Package       |
| `circuits`, keys   | The published proving keys, against the pinned sources and the committed keys                                                                                                                                                    | `check` and `test:keys`                                                                                                                                                      | Test vault keys (see below) |
| `prover`           | Both engines, damaged files, slow downloads, bad input, and the change to snarkjs when arkworks fails                                                                                                                            | Rust tests, Vitest and a run in Chrome, with real proofs, valid and altered                                                                                                  | Test Prover Package         |
| `app`              | Receiving, private withdrawals and public returns, lost answers, no connection, stale proofs, altered calls, a node that lies or fails, that nobody is paid twice, both languages, and that no secret is stored or logged        | Vitest and a run through the screens in Chrome, with real proofs, against a vault double that speaks the contract's ABI over RPC, with answers dropped, delayed or reordered | Test App                    |
| `app` with `relay` | The app's calls through the relay's own server, bundler and paymaster: repeated calls, lost answers, reverts and expired calls                                                                                                   | Vitest on a local chain                                                                                                                                                      | Test App                    |
| `app`, publishing  | That the build stops without a vault or with code of the tests in it, the settings made from a deployment record, the host's folder and headers, and that a list goes online only if it is the vault's, and changes nothing else | Vitest. The run in Chrome uses the host's headers                                                                                                                            | Test App                    |
| `relay`            | The list of allowed calls, limits in total and by client, paying once, reverted calls, shutdown, what it logs, and both sets of settings for the test vault                                                                      | Vitest, and end-to-end runs on a local chain with the real EntryPoint, a bundler and a mock paymaster                                                                        | Test Relay                  |
| `site`             | The font download and its hashes, the line breaks of every page at 12 widths, the types and the build                                                                                                                            | Node's test runner, Chrome and `next build`                                                                                                                                  | Test Site, Typecheck        |
| Contracts          | Contract tests, gas numbers, that the exported ABI and verifiers match their sources, and the deployment on local chains. The workspace is [written separately](../CONTRIBUTING.md#isolated-checkout), with its own docs         | Foundry and Node scripts, as listed in [`ci.yml`](../.github/workflows/ci.yml)                                                                                               | Test Contracts              |
| Repository scripts | The CI gate, coverage report, proof checks, provenance check and secret scan                                                                                                                                                     | `node --test scripts/*.test.mjs`                                                                                                                                             | Repository guards           |

Each package's README has the commands to run its tests and what they need.

## How CI runs it

[`ci.yml`](../.github/workflows/ci.yml) runs every job on each pull request into `main` and each push to `main`. It also lints, checks formatting, type-checks and builds the workspaces. `CI gate` passes only if every job passes, so a skipped or cancelled job fails it.

[`circuit-keys.yml`](../.github/workflows/circuit-keys.yml) runs the `Test vault keys` job on pull requests that change `packages/circuits` or the workflow, and by hand. It is outside the gate.

## Line coverage

From the [CI run on `main`](https://github.com/galeonprotocol/galeon/actions/runs/52846171097) at `d163a0b`, 30 December 2026. Each number is in the job summary and in the log of the job's `test:coverage` step, which needs a GitHub sign-in.

| Package                                  | Lines        | Left out of the number                                                                         | Command                                           |
| ---------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `stealth`                                | 100%         | Nothing                                                                                        | `pnpm --filter @galeon/stealth test:coverage`     |
| `circuits`                               | 100%         | The command-line scripts in `scripts/`                                                         | `pnpm --filter @galeon/circuits test:coverage`    |
| `app`                                    | 99.73%       | The screens (`src/ui`, `src/main.tsx`), which the Chrome run covers, and the scripts' commands | `pnpm --filter @galeon/app test:coverage`         |
| `prover`                                 | 99.49%       | The Rust code and `src/worker.ts`                                                              | `pnpm --filter @galeon/prover test:coverage`      |
| `wallet-core`                            | 98.61%       | Nothing                                                                                        | `pnpm --filter @galeon/wallet-core test:coverage` |
| `relay`                                  | 98.05%       | Nothing                                                                                        | `pnpm --filter @galeon/relay test:coverage`       |
| `site`, contracts and repository scripts | Not measured | They have no coverage suite                                                                    |                                                   |

CI reports coverage without a minimum. The author gives the numbers before and after in the pull request, and they must not drop.

## Not tested yet

- **The whole flow on a public network.** It passed in Chrome [against the contract's own code](https://github.com/galeonprotocol/galeon/pull/119) on a local copy of Base Sepolia, by hand. The automated tests use a double, so they don't show what the contract does.
- **The real hosts.** Neither the app nor the relay has run on Vercel or Railway, and the test that asks Pimlico for a price is skipped without a key.
- **Phones in CI.** Proof times on the reference phone were [measured by hand](../packages/prover/README.md#speed-and-memory). [#28](https://github.com/galeonprotocol/galeon/issues/28) lists the phone runs that are left and will set the time budget.
- **Other browsers.** CI runs Chrome only. It tests the path Safari and Firefox take, snarkjs on a page without isolation, but not in those browsers.
- **Accessibility and people.** The run in Chrome checks part of what a screen reader gets. Nobody has used the app with one on a phone, and no recipient has tried it.
- **Large wallets in CI.** The restore of 10,000 payments runs only with `WALLET_LARGE=1`.
- **Withdrawals with five outputs.** `wallet-core` has no inputs for `transact_1x5`, and no test vault circuit exists for it.
- **Research scripts.** The runs in [`research/2027`](../research/2027/README.md) are repeated by hand.
- **Independent review.** No security review of the contracts, wallet, app, relay, prover, circuits or hash constants.
