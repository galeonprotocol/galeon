# Contributing

## Isolated checkout

Use Node 22, pnpm 10.6.1 and [Gitleaks](https://github.com/gitleaks/gitleaks/releases) 8.30.1 or later in major version 8. CI pins 8.30.1. Use a full clone for the history checks.

```sh
git clone --no-recurse-submodules https://github.com/galeonprotocol/galeon.git galeon-clean
cd galeon-clean
git config --local submodule.recurse false
test ! -e packages/0xbow/.git
pnpm install --frozen-lockfile
```

Keep the submodule uninitialized. Avoid recursive pulls and submodule updates.
For contract work, open only the isolated checkout in a fresh session. Disable
automatic context and indexing. Use the workspace marked `galeonCleanRoom` in
its package manifest. Read its README and provenance template first.

Only the designated contract author implements contracts. Limit inputs to
approved specifications, circuit sources, released symbols and verification keys.
Exclude upstream contract code, designs, SDK commentary and prototype implementations.
If a source or prior exposure is uncertain, stop for review. Keep generated exports
outside the authored workspace. Each authored source needs its own provenance
record and matching comment within the first ten lines.

## Change and review

Branch from current `main` using `type/short-description`. Use Conventional Commits
with lowercase type and scope and a header of at most 72 characters. Use your own
Git identity. Omit tool credits and co-author trailers. Sign off each commit
(`git commit -s`) to certify the [Developer Certificate of Origin](https://developercertificate.org/).
You license each contribution under the terms of the part it changes, as listed in
[LICENSING.md](LICENSING.md). Identify copied material and keep its notices.

Every PR requires the other engineer's approval. Leave review suggestions for
the author to push, then review the final revision. Resolve all conversations.
Review the full diff, each outgoing commit and message, and the PR text for public
release. Keep private information and secrets out. Report security concerns
[privately](SECURITY.md).

### Emergency merges

A repository admin can merge a pull request without approval. Use it only when
waiting would leave `main` broken or users at risk. Wait for the checks unless
they are what is broken. Explain the reason in the pull request before merging.
The other engineer reviews it afterwards. Direct pushes to `main` stay blocked.

## Local checks

```sh
pnpm lint
pnpm format:check
pnpm build
pnpm typecheck
node --test scripts/*.test.mjs
node scripts/check-provenance.mjs
node scripts/check-proofs.mjs verifiers
node scripts/check-proofs.mjs artifacts
sh scripts/scan-secrets.sh --self-test
sh scripts/scan-secrets.sh origin/main HEAD

pnpm --filter @galeon/stealth test:coverage
pnpm --filter @galeon/indexer test:coverage
pnpm --filter @galeon/contracts test
pnpm --filter @galeon/contracts test:coverage
```

For the API, first provision disposable PostgreSQL and Redis instances. Match
the test settings in the `legacy-api` job and verify the test database target.
The suite migrates and truncates tables. Run `pnpm --filter @galeon/api test:coverage`.

The install enables local hooks. The pre-commit hook blocks private files,
`.env` files and staged secrets, then formats staged files. The commit-msg hook
checks Conventional Commits and rejects AI attribution lines. The pre-push hook
checks outgoing commits and blocked paths. Install the scanner with
`brew install gitleaks` or use a compatible release. For a shallow clone, run
`git fetch --unshallow`. After dependency changes, regenerate the
[inventory](docs/dependencies.md) with `pnpm inventory` and review the
metadata and unknowns. Review circuit dependencies and the
submodule pin separately from routine updates.

## Reading CI

Require `CI gate`. All jobs run. Mantle failures are advisory on PRs outside
the prototype, shared packages, CI scripts, workflow and root build configuration.
Missing, skipped and cancelled jobs fail the gate. Pushes to `main` require every job.
When adding a job, include it in the gate's `needs`, policy and tests.

Line coverage is reported per suite without a percentage threshold. Initial local results:

| Package          | Scope                  | Covered / total |  Lines |
| ---------------- | ---------------------- | --------------: | -----: |
| Stealth          | Source                 |       522 / 671 | 77.79% |
| Indexer          | Source                 |       116 / 876 | 13.24% |
| API              | Application            |   3,471 / 9,128 | 38.02% |
| Mantle contracts | Instrumented contracts |       217 / 355 | 61.13% |

Web, pool, config, types and tooling have no separate coverage suites.
The independent contract workspace has no implementation. Keep unmeasured
packages separate from scored results.

## Proof checks

Use genuine proofs from approved inputs for every value path, including
rejection cases. The verifier check looks for mock and fake names in source,
imports and loaders. It cannot determine runtime behavior. Extend the patterns
in `scripts/check-proofs.mjs` and add a failing example to `scripts/proofs.test.mjs`
when introducing a new language, loader or naming convention.

[The manifest](config/proof-artifacts.json) maps repository-relative paths to
lowercase SHA-256 digests. Empty means no approved files. The check covers proof
extensions and files under `circuits`, `artifacts`, `proofs` and `keys` in public
or static trees. Register new serving paths and negative tests before use.
Verify inputs independently before adding hashes. The checks exempt only unchanged
prototype paths listed against the fixed baseline in the script. A renamed or
changed file is checked again. This check covers repository files only.

## Decisions and releases

Open a Decision record issue with public context and alternatives. Copy
[the template](docs/decisions/template.md) to `docs/decisions/NNNN-short-title.md`,
link both ways and submit for review. Reserve `0001` for the first public architecture
decision. Supersede an accepted record with a linked new one.

Use immutable tags on reviewed commits. Start testnet alpha at `v0.1.0-alpha.1`
and candidate at `v0.1.0-rc.1`. Increment the suffix for each revised build.
Attach a versioned deployment manifest with these fields for every deployment.

- Tag, commit, chain ID, deployment block, transaction IDs, addresses and chain profile.
- Per enabled proof shape, input revision, verified artifact hashes and release locations, export command and tool versions, generated source hash, compiler and complete build settings.
- Actual dispatch target, rebuilt and deployed runtime hashes and hash algorithm, ABI, ordered public signals and comparison results.
- Read-only results through the actual dispatch path for acceptance of a valid proof and rejection of an altered proof, with reproducible fixtures and CI evidence.

Reproduce the verifier export byte for byte. Disable any shape with missing
or mismatched evidence. Recheck every deployment and every changed artifact.
