# 2027 feasibility runs

Scripts behind the [2027 architecture decision record](../../docs/decisions/0001-2027-architecture.md). They answer three questions: does the planned note format support partial withdrawals, restore and proof of source, do the Privacy Pools v2 circuits work on BLS12-381, and can a lost wallet be restored from its phrase and spend again?

**This is trial code. It has not been audited, and it must never hold real funds.** It uses synthetic data and has no vault contract. The keys it creates are disposable.

## Requirements

- macOS or Linux with `curl` and `tar`
- Node.js 22.12 or later
- [circom](https://docs.circom.io/) 2.2.3
- [Anvil](https://getfoundry.sh/), only for the gas figures and the full wallet run

Every download is checked against a pinned SHA-256. The folders are not part of the pnpm workspace, so use `npm` inside each one.

## Note format

It uses the circuits and keys built in `bls12-381`, so build those first:

```sh
cd research/2027/bls12-381
npm ci --ignore-scripts
npm run build
cd ../note-format
npm ci --ignore-scripts
npm test
```

It runs 66 checks with the BLS12-381 circuits and Groth16 proofs: two deposits, two partial withdrawals with change, a restore from the seed phrase in a new process, proof of source before and after it, and rejected forgeries. It also checks that a new vault version shares no key with the old one, and that a wallet sets aside envelopes it can't use and restores the rest. The format is not frozen yet.

The events, registrations, transfers and finality are simulated. Proof of source covers funds the same owner deposited. Payments received inside the pool return `unsupported`.

## BLS12-381

```sh
cd research/2027/bls12-381
npm ci --ignore-scripts
npm test
npm run gas
```

- **`build.mjs`** compiles the circuits with BLS12-381 hash constants and creates the keys. It took about six and a half minutes on an M4 Max and needs about 650 MB of disk.
- **`build.mjs deposit transact_1x1`** makes only those circuits, with Groth16 keys. The app and its CI job use it. It took under five minutes on the same computer.
- **`prove.mjs`** makes six proofs per circuit and proof system, verifies them, and checks that altered signals and proofs are rejected. Set `RAPIDSNARK` to the path of a [rapidsnark](https://github.com/iden3/rapidsnark) 0.1.0 prover to time native proving too.
- **`gas.mjs`** runs the verifiers that snarkjs generates on a local Anvil chain.
- **`exit.mjs`** is a JavaScript model of the exit without proofs: who gets paid, what is refused, and what happens when a forged note exists.

Results on 15 Dec 2026 (M4 Max, 36 GB, Node 22.20.0):

| Circuit                  | System  | Key size | JavaScript | Native | Verifier gas |
| ------------------------ | ------- | -------- | ---------- | ------ | ------------ |
| Deposit                  | Groth16 | 1.3 MB   | 0.16 s     | 0.02 s | 237,980      |
| Deposit                  | PLONK   | 8.3 MB   | 1.06 s     | 0.06 s | 322,933      |
| Single-input withdrawal  | Groth16 | 25.8 MB  | 0.63 s     | 0.14 s | 272,350      |
| Single-input withdrawal  | PLONK   | 175.1 MB | 13.51 s    | 0.46 s | 331,818      |
| Public exit (`ragequit`) | Groth16 | 8.5 MB   | 0.25 s     | 0.06 s | 263,709      |
| Public exit (`ragequit`) | PLONK   | 41.3 MB  | 3.52 s     | 0.17 s | 327,533      |

Times are the median of five proofs after a warm-up and leave out building the witness. Gas is one call to the bare verifier, and it changes slightly from proof to proof. A vault adds hashing, storage and transfers. None of this was measured on a phone or in a browser.

### Limits

- **The hash constants are not reviewed.** They come from an [open circomlib pull request](https://github.com/iden3/circomlib/pull/176), pinned to one commit. `poseidon-bls12381` computes the same hashes in the test data, but a match does not prove the parameters are sound.
- **The Groth16 keys come from one machine,** so whoever ran the script could forge proofs.
- **PLONK uses [Midnight's public setup](https://github.com/midnightntwrk/midnight-trusted-setup).** The script checks the download and one pairing. It doesn't replay the ceremony checks.

## Full wallet run

It needs the circuits and keys from `bls12-381`, the wallet core package and Anvil:

```sh
cd research/2027/bls12-381
npm ci --ignore-scripts
npm run build
cd ../../..
pnpm install --frozen-lockfile
pnpm --filter @galeon/wallet-core build
cd research/2027/wallet-run
npm ci --ignore-scripts
npm test
```

One phone, in its own process, makes two deposits and a partial withdrawal, and is then lost. A second process gets only the recovery phrase and two copies of the public events. It restores the notes and the balance, spends a note and makes a public exit. Each step uses a real Groth16 proof, accepted by the generated verifier on a local Anvil chain. The run also checks that altered proofs, a reused proof and a changed destination are refused.

The vault is simulated: its accounting, roots and spent set are checked in JavaScript, and no USDC moves. The proof context is a stand-in until the contract interface is agreed. It runs on a computer, not on a phone. Set `RAPIDSNARK` to a [rapidsnark](https://github.com/iden3/rapidsnark) 0.1.0 prover to prove natively.

## Sources and licences

The scripts are GPL-3.0-or-later. Nothing from upstream is copied here; the scripts download it. The circuit files in release `v1.0.0` are identical to tag `v1.0.2` (commit `1ee57b03`), the version named in the decision record.

| Source                                                                                                                 | Used for                 | Licence                      |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------ | ---------------------------- |
| [Privacy Pools v2](https://github.com/0xbow-io/privacy-pools-v2-monorepo/releases/tag/v1.0.0) circuit release `v1.0.0` | Circuits                 | GPL-3.0-or-later             |
| [circomlib pull request 176](https://github.com/iden3/circomlib/pull/176) at `4fef2e31`                                | BLS12-381 hash constants | LGPL-3.0                     |
| [Midnight trusted setup](https://github.com/midnightntwrk/midnight-trusted-setup), enough for circuits up to 2^16 rows | PLONK setup              | To be confirmed for the data |
