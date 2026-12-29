# Licensing

New Galeon software, starting with the 2027 build, is licensed under the
[GNU General Public License](LICENSE), version 3 or any later version
(`GPL-3.0-or-later`). The proof circuits and the prover it builds on use the GPL,
so the app that combines them is distributed under GPL version 3. One license
for new code keeps that simple, and everyone who receives Galeon can study,
change and share it.

Licenses apply by component. Code published before the 2027 build keeps the
license it was published with.

## What each part uses

| Part                                                                                                                       | License                             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New software: protocol contracts, SDK, apps, services, repository tooling                                                  | GPL-3.0-or-later                    | Applies to new workspaces and to the files at the repository root, `research/`, `scripts/` and `.github/`.                                                                                                                                                                                                                                                                                                              |
| Published before 2027: `apps/site` (formerly `apps/web`), `packages/stealth`, `packages/eslint-config`                     | [MIT](LICENSES/MIT.txt)             | Unchanged.                                                                                                                                                                                                                                                                                                                                                                                                              |
| The 2025 prototype at the tag [`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1) | As published                        | Removed from `main`. At the tag, `apps/api`, `apps/indexer`, `packages/types` and `packages/config` are MIT; `packages/pool` and `packages/contracts` are Apache-2.0 with code from [0xbow privacy-pools-core](https://github.com/0xbow-io/privacy-pools-core), where an MIT header in a Solidity file prevails; the generated Groth16 verifiers in `packages/contracts/contracts/privacy-pool/verifiers/` are GPL-3.0. |
| Circuits and generated proof artifacts                                                                                     | Stated per artifact                 | Recorded with each selected revision. Upstream terms are kept.                                                                                                                                                                                                                                                                                                                                                          |
| Documentation and designs                                                                                                  | [CC BY 4.0](LICENSES/CC-BY-4.0.txt) | `docs/` (including the litepaper) and other prose. Code samples follow the license of the component they describe.                                                                                                                                                                                                                                                                                                      |
| Third-party code and dependencies                                                                                          | Their own licenses                  | See [docs/dependencies.md](docs/dependencies.md). The writing guide adapts text under MIT; its notice is in `.claude/skills/galeon-writing/references/patterns.md`.                                                                                                                                                                                                                                                     |
| The Galeon name and logo                                                                                                   | Not licensed                        | Forks may reuse the code but must not present themselves as Galeon.                                                                                                                                                                                                                                                                                                                                                     |

A license header in a file prevails over this table.

## Combining parts

A folder boundary alone does not decide the license of a combined program.
MIT and Apache-2.0 code can be part of a GPL version 3 program as long as their
notices are kept. GPL code cannot be relicensed as MIT or Apache-2.0.

The prototype web app at the tag `mantle-legacy-v1` combines `snarkjs` (GPL-3.0)
with Reown AppKit, which has its own license and is not open source. Check both
before redistributing a build of it. The public site on `main` includes neither,
and the 2027 build will not include Reown or WalletConnect packages.

The public site uses the Switzer typeface from Indian Type Foundry under the
[ITF Free Font License](https://www.fontshare.com/licenses/itf-ffl). The font
files are not in this repository and are not covered by its licenses. The site
build downloads them from Fontshare and checks their hashes.
The recipient app can use it too, on our own site, through an optional download.
Builds of the app for anyone else leave it out and use Atkinson Hyperlegible Next
(SIL Open Font License 1.1).

## Reusable libraries

Libraries that other wallets may embed are kept separate from proving code. If
an integration needs one under a permissive license, that is decided for that
library before it accepts outside contributions.

## Contributions

Contributions are accepted under the license of the part they change. Sign off
each commit with `git commit -s` to certify the
[Developer Certificate of Origin](https://developercertificate.org/). Say so when
you include someone else's code, and keep its notices.
