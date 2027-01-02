# @galeon/circuits

The three circuits the first test vault verifies, built for BLS12-381, with throwaway Groth16 keys:

- `deposit` adds a note.
- `transact_1x1` spends one note into one new note and an optional payout. It is the withdrawal.
- `ragequit` is the public exit of one note.

> **Test keys only.** One machine made phase 1 and phase 2 alone. Whoever controlled it could have kept the secret values and could forge proofs, and nobody can check that they didn't. These keys are for a vault that holds test assets and will be thrown away. The public setup record in [#92](https://github.com/galeonprotocol/galeon/issues/92) is still to come, on a public BLS12-381 phase 1.

The circuits and their hash constants have had no security review. The constants come from an [open circomlib pull request](https://github.com/iden3/circomlib/pull/176), pinned to one commit.

## How it connects

- [`wallet-core`](../wallet-core) prepares the inputs of these circuits. The tests here use it to make theirs.
- [`prover`](../prover) makes proofs from a circuit's `.wasm` and `.zkey`.
- [`apps/app`](../../apps/app) proves with these keys. Its build takes the hashes from the manifest and refuses other files.
- The first test vault verifies with them. It keeps the keys it was deployed with.

The build uses [circom](https://github.com/iden3/circom) 2.2.3, which it downloads, and [snarkjs](https://github.com/iden3/snarkjs) 0.8.0.

## Verification keys

[`keys/`](keys) holds one `<circuit>.vk.json` per circuit, as snarkjs 0.8.0 exports it. Numbers are decimal. Points are `[x, y, z]` with `z` equal to 1 (`[1, 0]` in G2), and each G2 coordinate is `[c0, c1]`, for `c0 + c1·u`. `IC` has one point more than there are public signals: the first is the constant term, and `IC[i + 1]` goes with signal `i`.

Every signal is a number below the BLS12-381 scalar field order, `52435875175126190479447740508185965837690552500527637822603658699938581184513`. A verifier has to refuse any signal at or above it. snarkjs does, but the EVM's BLS12-381 precompiles (EIP-2537) accept larger scalars, so there the same proof would also pass with `nullifierHash` plus the order.

Public signals, in proof order:

| Signal | `deposit`          | `transact_1x1`         | `ragequit`      |
| ------ | ------------------ | ---------------------- | --------------- |
| 0      | `outputCommitment` | `nullifierHashes[0]`   | `nullifierHash` |
| 1      | `tokenId`          | `outputCommitments[0]` | `commitment`    |
| 2      | `value`            | `stateRoot`            | `keystoreRoot`  |
| 3      | `context`          | `keystoreRoot`         | `ownerAddress`  |
| 4      |                    | `associationSetRoot`   | `value`         |
| 5      |                    | `amountOut`            | `tokenId`       |
| 6      |                    | `tokenIdOut`           | `label`         |
| 7      |                    | `context`              |                 |

[`keys/manifest.json`](keys/manifest.json) has the same order in `circuits.<name>.signals`, read from the compiled circuit, and the SHA-256 and size of every file, including those that aren't in the repository. `test/proofs/` has one real proof per key, made from small public numbers.

## Download the other files

The proving keys, the circuit files and phase 1 are not in the repository. They are the artifact `test-vault-setup` of the workflow run that `run` names in the manifest. GitHub keeps it for 90 days, and nobody can remake a lost proving key: without it, the vault gets no new proofs. The maintainers keep a second copy outside GitHub. If you depend on the files, **keep a copy of your own outside this folder**. The manifest's hashes tell whether a copy is the right one. With `jq` and the [GitHub CLI](https://cli.github.com) signed in, from the repository root:

```bash
gh run download "$(jq .run packages/circuits/keys/manifest.json)" --name test-vault-setup --dir packages/circuits/.work/keys
```

Without it, open `https://github.com/galeonprotocol/galeon/actions/runs/<run>` while signed in to GitHub and unpack the artifact into `packages/circuits/.work/keys`.

An app needs `<circuit>.wasm` and `<circuit>.zkey`, and pins the hashes from the manifest.

## Check them

Needs Node 26, pnpm, `curl` and `tar`, on Linux x64 or macOS. It has run on Linux only so far. On Apple silicon, circom runs through Rosetta. After the download, on a clean checkout:

```bash
pnpm install --frozen-lockfile
```

```bash
pnpm --filter @galeon/circuits check
```

The check takes about a minute on four cores. It stops with an error on the first mismatch, and ends with `OK` when all of this holds:

1. Every file has the SHA-256 and size in the committed manifest.
2. The circuits, rebuilt from the pinned sources with circom 2.2.3, are the same files, byte for byte, with the public signals in the listed order.
3. snarkjs accepts phase 1, and each proving key against its circuit and that phase 1.
4. Each key has a phase 2 contribution, and its verification key is the committed one.

It can't show that the secret values were destroyed.

This makes a new proof with each downloaded key, verifies it with the committed one, and expects every altered copy to be refused:

```bash
pnpm --filter @galeon/wallet-core build
```

```bash
pnpm --filter @galeon/circuits test:keys
```

## Make new keys

```bash
pnpm --filter @galeon/circuits make
```

It builds the circuits and makes phase 1, phase 2, the keys and the manifest in `.work/new`, which must be empty. On GitHub's four-core runner that takes about half an hour, most of it phase 1. The secret values come from the operating system's secure random source and stay in the memory of that process: they are not written to disk, passed as arguments or printed.

To check it before it is committed, give its folder twice, as the files and as the reference: `pnpm --filter @galeon/circuits check <folder> <folder>`.

The committed keys come from the [`Circuit keys`](../../.github/workflows/circuit-keys.yml) workflow, so that the artifact and the keys belong together. To replace them:

1. Run the workflow by hand with `new`, and download its artifact.
2. Copy the three `.vk.json` files and `manifest.json` to `keys/`, and update their hashes in [`config/proof-artifacts.json`](../../config/proof-artifacts.json).
3. Build `@galeon/wallet-core` and run `node scripts/write-proofs.mjs .work/keys` in this folder.
4. Make the proofs of the [shared vectors](../wallet-core/test/vectors/README.md#making-them-again) again.

A vault keeps the keys it was deployed with, so new keys need a new vault. Don't re-run the run in the manifest, because it would make other keys under the same number. Before the 90 days end, run the workflow without `new`: it checks the same files and stores them again. Then put the new run's number in `run`.

## Tests

```bash
pnpm --filter @galeon/wallet-core build
```

```bash
pnpm --filter @galeon/circuits test:coverage
```

The tests verify the committed proofs, valid and altered, build the three circuits, and make two real setups for `deposit`, which they then alter to see that the check refuses them: changed bytes, missing contributions, reordered points and files from another setup.

## Sources and licences

The scripts are GPL-3.0-or-later. The build downloads the circuits and constants and compares them with pinned hashes. The compiled circuits and keys derive from them.

| Source                                                                                                                 | Licence          |
| ---------------------------------------------------------------------------------------------------------------------- | ---------------- |
| [Privacy Pools v2](https://github.com/0xbow-io/privacy-pools-v2-monorepo/releases/tag/v1.0.0) circuit release `v1.0.0` | GPL-3.0-or-later |
| [circomlib](https://github.com/iden3/circomlib) 2.0.5                                                                  | GPL-3.0          |
| [circomlib pull request 176](https://github.com/iden3/circomlib/pull/176) at `4fef2e31`                                | LGPL-3.0         |
| [@zk-kit/binary-merkle-root.circom](https://github.com/privacy-scaling-explorations/zk-kit.circom) 2.0.0               | MIT              |
