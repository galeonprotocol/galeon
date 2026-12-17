# Dependency inventory

Run `pnpm install --frozen-lockfile` and `pnpm inventory` at the repository root.
[Machine-readable inventory](dependencies.jsonl) covers 1981 external package versions.
Each record lists the declared license and flags. The `prod` array lists workspaces that use the
version directly or transitively in production. The `dev` array lists those using it only in
development. Linked workspaces have their own rows.

| Component                    | Declared         | Versions | MIT | GPL family | Unknown |
| ---------------------------- | ---------------- | -------: | --: | ---------: | ------: |
| `@galeon/api`                | MIT              |      737 | 607 |          0 |      16 |
| `@galeon/config`             | MIT              |      297 | 171 |          0 |      84 |
| `@galeon/contracts`          | Apache-2.0       |      768 | 550 |          1 |      17 |
| `@galeon/eslint-config`      | MIT              |      138 | 105 |          0 |       0 |
| `@galeon/indexer`            | MIT              |      521 | 344 |          0 |     107 |
| `@galeon/pool`               | Apache-2.0       |      247 | 164 |          9 |      27 |
| `@galeon/protocol-contracts` | GPL-3.0-or-later |        0 |   0 |          0 |       0 |
| `@galeon/stealth`            | MIT              |      362 | 192 |          0 |     119 |
| `@galeon/types`              | MIT              |      148 |  54 |          0 |      84 |
| `@galeon/wallet-core`        | GPL-3.0-or-later |      385 | 213 |          0 |     119 |
| `@galeon/web`                | MIT              |      617 | 429 |         10 |      79 |
| `galeon`                     | GPL-3.0-or-later |      277 | 226 |          0 |       5 |

Flags can overlap. The GPL family includes LGPL and AGPL. Unknown covers missing declarations,
license file references and optional packages unavailable on this platform (darwin/arm64).
Separate artifact entries track experimental files and pending reviews. Circuit and SDK flags
include the expected licenses pending verification. This inventory records metadata only.
