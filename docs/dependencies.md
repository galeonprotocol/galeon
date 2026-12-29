# Dependency inventory

Run `pnpm install --frozen-lockfile` and `pnpm inventory` at the repository root.
[Machine-readable inventory](dependencies.jsonl) covers 518 external package versions.
Each record lists the declared license and flags. The `prod` array lists workspaces that use the
version directly or transitively in production. The `dev` array lists those using it only in
development. Linked workspaces have their own rows.

| Component                    | Declared         | Versions | MIT | GPL family | Unknown |
| ---------------------------- | ---------------- | -------: | --: | ---------: | ------: |
| `@galeon/app`                | GPL-3.0-or-later |      335 | 203 |          8 |      76 |
| `@galeon/circuits`           | GPL-3.0-or-later |      335 | 203 |          9 |      76 |
| `@galeon/eslint-config`      | MIT              |      123 |  94 |          0 |       0 |
| `@galeon/protocol-contracts` | GPL-3.0-or-later |        1 |   1 |          0 |       0 |
| `@galeon/prover`             | GPL-3.0-or-later |      334 | 202 |          8 |      76 |
| `@galeon/relay`              | GPL-3.0-or-later |      295 | 182 |          0 |      76 |
| `@galeon/site`               | MIT              |      239 | 133 |          1 |      63 |
| `@galeon/stealth`            | MIT              |      288 | 175 |          0 |      76 |
| `@galeon/vault-abi`          | GPL-3.0-or-later |        0 |   0 |          0 |       0 |
| `@galeon/wallet-core`        | GPL-3.0-or-later |      310 | 193 |          0 |      76 |
| `galeon`                     | GPL-3.0-or-later |      202 | 157 |          0 |       5 |

Flags can overlap. The GPL family includes LGPL and AGPL. Unknown covers missing declarations,
license file references and optional packages unavailable on this platform (darwin/arm64).
Separate artifact entries track pending reviews. Circuit and SDK flags
include the expected licenses pending verification. This inventory records metadata only.
