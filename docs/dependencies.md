# Dependency inventory

Run `pnpm install --frozen-lockfile` and `pnpm inventory` at the repository root.
[Machine-readable inventory](dependencies.jsonl) covers 1953 external package versions.
Each record lists the declared license and flags. The `prod` array lists workspaces that use the
version directly or transitively in production. The `dev` array lists those using it only in
development. Linked workspaces have their own rows.

| Component                    | Declared   | Versions | MIT | GPL family | Unknown |
| ---------------------------- | ---------- | -------: | --: | ---------: | ------: |
| `@galeon/api`                | MIT        |      732 | 601 |          0 |      16 |
| `@galeon/config`             | MIT        |      260 | 166 |          0 |      55 |
| `@galeon/contracts`          | Apache-2.0 |      756 | 544 |          1 |      17 |
| `@galeon/eslint-config`      | MIT        |      132 | 102 |          0 |       0 |
| `@galeon/indexer`            | MIT        |      454 | 332 |          0 |      53 |
| `@galeon/pool`               | Apache-2.0 |      247 | 164 |          9 |      30 |
| `@galeon/protocol-contracts` | UNKNOWN    |        0 |   0 |          0 |       0 |
| `@galeon/stealth`            | MIT        |      352 | 206 |          0 |      87 |
| `@galeon/types`              | MIT        |      118 |  54 |          0 |      55 |
| `@galeon/web`                | MIT        |      724 | 521 |         11 |      77 |
| `galeon`                     | UNKNOWN    |      268 | 220 |          0 |       5 |

Flags can overlap. The GPL family includes LGPL and AGPL. Unknown covers missing declarations,
license file references and optional packages unavailable on this platform (darwin/arm64).
Separate artifact entries track experimental files and pending reviews. Circuit and SDK flags
include the expected licenses pending verification. This inventory records metadata only.
