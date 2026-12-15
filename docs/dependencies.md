# Dependency inventory

Run `pnpm install --frozen-lockfile` and `pnpm inventory` at the repository root.
[Machine-readable inventory](dependencies.jsonl) covers 1955 external package versions.
Each record lists the declared license and flags. The `prod` array lists workspaces that use the
version directly or transitively in production. The `dev` array lists those using it only in
development. Linked workspaces have their own rows.

| Component                    | Declared         | Versions | MIT | GPL family | Unknown |
| ---------------------------- | ---------------- | -------: | --: | ---------: | ------: |
| `@galeon/api`                | MIT              |      737 | 607 |          0 |      16 |
| `@galeon/config`             | MIT              |      295 | 169 |          0 |      84 |
| `@galeon/contracts`          | Apache-2.0       |      770 | 552 |          1 |      17 |
| `@galeon/eslint-config`      | MIT              |      138 | 105 |          0 |       0 |
| `@galeon/indexer`            | MIT              |      467 | 337 |          0 |      57 |
| `@galeon/pool`               | Apache-2.0       |      246 | 163 |          9 |      27 |
| `@galeon/protocol-contracts` | GPL-3.0-or-later |        0 |   0 |          0 |       0 |
| `@galeon/stealth`            | MIT              |      388 | 208 |          0 |     116 |
| `@galeon/types`              | MIT              |      148 |  54 |          0 |      84 |
| `@galeon/web`                | MIT              |      619 | 431 |         10 |      79 |
| `galeon`                     | GPL-3.0-or-later |      275 | 224 |          0 |       5 |

Flags can overlap. The GPL family includes LGPL and AGPL. Unknown covers missing declarations,
license file references and optional packages unavailable on this platform (darwin/arm64).
Separate artifact entries track experimental files and pending reviews. Circuit and SDK flags
include the expected licenses pending verification. This inventory records metadata only.
