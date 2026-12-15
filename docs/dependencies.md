# Dependency inventory

Run `pnpm install --frozen-lockfile` and `pnpm inventory` at the repository root.
[Machine-readable inventory](dependencies.jsonl) covers 1972 external package versions.
Each record lists the declared license and flags. The `prod` array lists workspaces that use the
version directly or transitively in production. The `dev` array lists those using it only in
development. Linked workspaces have their own rows.

| Component                    | Declared         | Versions | MIT | GPL family | Unknown |
| ---------------------------- | ---------------- | -------: | --: | ---------: | ------: |
| `@galeon/api`                | MIT              |      736 | 606 |          0 |      16 |
| `@galeon/config`             | MIT              |      295 | 169 |          0 |      84 |
| `@galeon/contracts`          | Apache-2.0       |      768 | 550 |          1 |      17 |
| `@galeon/eslint-config`      | MIT              |      138 | 105 |          0 |       0 |
| `@galeon/indexer`            | MIT              |      519 | 342 |          0 |     107 |
| `@galeon/pool`               | Apache-2.0       |      245 | 162 |          9 |      27 |
| `@galeon/protocol-contracts` | UNKNOWN          |        0 |   0 |          0 |       0 |
| `@galeon/stealth`            | MIT              |      387 | 195 |          0 |     141 |
| `@galeon/types`              | MIT              |      148 |  54 |          0 |      84 |
| `@galeon/web`                | MIT              |      617 | 429 |         10 |      79 |
| `galeon`                     | GPL-3.0-or-later |      275 | 224 |          0 |       5 |

Flags can overlap. The GPL family includes LGPL and AGPL. Unknown covers missing declarations,
license file references and optional packages unavailable on this platform (darwin/arm64).
Separate artifact entries track experimental files and pending reviews. Circuit and SDK flags
include the expected licenses pending verification. This inventory records metadata only.
