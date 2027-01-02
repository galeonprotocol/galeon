# @galeon/wallet-core

Wallet logic for the 2027 Galeon vault: keys from a seed phrase, notes, encrypted note envelopes, scan and restore from public events, and witness inputs for the Privacy Pools v2 circuits on BLS12-381.

> **Prototype.** The note and envelope format is not final and may change without a migration path. This code has had no security review. The Poseidon constants for BLS12-381 have not been reviewed. Do not use it with real funds.

It is a TypeScript port of the note format script in `research/2027/note-format`, moved to the BLS12-381 scalar field. Its keys differ from that script's, which don't depend on the chain or the vault address. It has no contract ABI, no RPC client and no prover. `test/vectors/calls.mjs` writes independent values for the contexts, running hashes and signature with Foundry's `cast`. `test/vectors/keys.py` does the same for the keys, with Python's standard library and `cast`. The [shared vectors](test/vectors/README.md) next to them are for a vault contract too: hashes, trees, envelopes, contexts, signals, real proofs and calls to refuse.

## Use

```ts
import { deriveKeys, planDeposit, seal, restore, MemoryEventSource } from '@galeon/wallet-core'

const config = { chain: 31337n, vault: 101n, token: 102n, version: 1n }
const keys = await deriveKeys(phrase, config, { index: 0, rotation: 0 })
const plan = planDeposit(keys, 1_000_000n, 0n)
```

Chain, vault, token and version are always passed in. Nothing is global.

## Modules

| Module                  | Contents                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `field`                 | Field modulus, canonical checks (wire values are rejected, never reduced), Poseidon, note tag                    |
| `config`                | Vault configuration, the chain and vault domain, deposit ids                                                     |
| `phrase`, `keys`        | Spanish and English phrases, owner address, nullifying, revocation and viewing keys, note secrets, search limits |
| `notes`                 | Commitment, nullifier, deposit plans, change and payout outputs                                                  |
| `envelope`, `opener`    | Envelope header, HPKE seal and open and every rejection; batch opening in this thread or on workers              |
| `events`                | Neutral event shapes, the `EventSource` interface and an in-memory source                                        |
| `history`, `trees`      | Replay of finalized events, the keystore, association set and state trees, snapshots, saved restore progress     |
| `history-reader`        | Reader for the files of the [history service](../../apps/history/README.md), one at a time and checked           |
| `scan`, `restore`       | Note discovery, balance and spent set, owner and rotation recovery, two-source restore                           |
| `calls`, `registration` | What a deposit or withdrawal proof binds to, and the owner's signature that registers keys (EIP-712)             |
| `public-return`         | The terms of a public return, and the owner's signature on a transaction to the vault                            |
| `code`                  | The code a person shares to get paid: the owner's address in bech32m, with one prefix for each network           |
| `circuits`, `prover`    | Inputs and expected public signals for `deposit`, `transact_1x1` and `ragequit`; the `Prover` interface          |

## Code to get paid

`encodeCode(owner, chain)` gives `galeontest1p…` on Base Sepolia, `galeon1p…` on Base and `galeonlocal1p…` on a chain of one's own computer. Ordinary wallets refuse it, which is the point: money sent to the owner's address doesn't enter the vault.

It is [bech32m](https://github.com/bitcoin/bips/blob/master/bip-0350.mediawiki): the prefix, `1`, one character for the format version (1), 32 for the 20 bytes of the address and 6 for the checksum. `decodeCode(code, chain)` takes all lowercase or all uppercase, and refuses mixed case, another length, and any mistake in up to four characters. Its reasons are `code network` for a good code of another network, `code version` for a format it doesn't know, and `code` for the rest.

The code doesn't name the vault. An owner has another address in each vault, so whoever pays looks up the registration first, and a code of another vault has none.

## Derivation

Everything is big-endian. The seed is the BIP-39 seed of the phrase with an empty passphrase, and `r` is the order of the BLS12-381 scalar field.

- Deployment: the chain (32 bytes), the vault address (20) and the vault version (8). Every key depends on it, so one phrase has other keys and another address in every vault, and nobody can tell from them that it is the same person.
- Owner key: BIP-32 path `m/44'/60'/a'/b'/c'/d'/0/index`. The four steps are the first four 32-bit words of the SHA-256 of `Galeon/owner/1` and the deployment, each without its lowest bit.
- Application key: 32 bytes of HKDF-SHA256 of the seed, with salt `GALEON/PPv2/` followed by the deployment, and info `galeon-app-v1`.
- Branches: HKDF-SHA256 of the application key, with the owner index as salt (4 bytes), and as info the branch's name, a zero byte and its arguments.

| Branch                  | Arguments                                               | Bytes, and what they become                             |
| ----------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| `NK`, nullifying key    | None                                                    | 48, reduced modulo `r`                                  |
| `RK`, revocation key    | Rotation (8 bytes)                                      | 48, reduced modulo `r`                                  |
| `VIEW`, viewing key     | Zero (4 bytes)                                          | 32, the input of HPKE's DeriveKeyPair for DHKEM(X25519) |
| Note secrets (`SELF` …) | Chain (32 bytes), vault (20), then integers of 32 bytes | 48, reduced modulo `r`                                  |

In `test/vectors/keys.json`, `secret` is the `SELF` secret with one integer, 0.

- Owner indexes 0 to 3, revocation rotations 0 to 15 and grant programs 0 to 15.
- Secret keys stay in private fields. They are left out of JSON, structured clones and console output. The seed and phrase are not kept.

## Envelopes

An envelope is a 66-byte header, then the ciphertext: version (1 byte), KEM id (1), encapsulated key (32), nonce (32), then 248 bytes of ciphertext with the tag, 314 bytes in all. The whole header is bound to the ciphertext as associated data, with the chain, vault, role, output slot and commitment.

The version is `2`. Version 1 had no KEM id and is rejected. KEM ids (`ENVELOPE_KEM`):

| Id     | Suite                                                                      | Status      |
| ------ | -------------------------------------------------------------------------- | ----------- |
| `0x01` | HPKE base mode: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305 | Implemented |
| `0x02` | Hybrid HPKE with X25519 and ML-KEM                                         | Reserved    |
| `0x03` | Self-note sealed with a symmetric key derived from the seed, no KEM        | Reserved    |

The ids are read before the size, because another suite may have another size. `open` and `checkHeader` reject an unknown version with `envelope version`, and an unknown or reserved KEM id with `envelope kem`. A scan sets such envelopes aside with the same reason, so they show up in `setAside` instead of being skipped as someone else's. A reserved id gets its own size and opener when it is implemented, so the note format and seed restore stay as they are.

## Restore

`restore` reads the same height range from two event sources. It accepts odd but harmless events that a vault might take, such as an empty deposit, because one of them would otherwise stop every wallet. It rejects a range that differs in length (`incomplete range`), a range that does not end at the trusted checkpoint (`snapshot mismatch`), sources that disagree on any envelope (`envelope mismatch`) and a history that does not replay. It then finds every owner index of the phrase and its latest rotation, and scans for its notes. Envelope contents never make the history check fail.

Options:

- `finalState`: the vault's tree roots and sizes and the running Keccak-256 hashes of nullifiers and of deliveries (leaf index, commitment and envelope hash) at `to`, read at one finalized block. By default (`verify.mode` `final-state`) the history check checks every field of each event except the roots in past proofs, then builds the trees once and compares them with these values. `verify.mode` `full` instead rechecks the roots in every past proof's public signals as it replays; it is kept for debugging and for the equivalence tests.
- `verify.progress`: a `ProgressStore` that keeps the last verified index and digests every `verify.every` events (1000 by default). A restart resumes from it when the same prefix comes back in the same mode, and starts over otherwise. Keep it where the wallet keeps its other data. `MemoryProgressStore` is for tests.
- `opener`: how envelopes are opened. The default opens them in this thread with libsodium's X25519 compiled to WebAssembly, or pure JS (`@noble/curves`) where WebAssembly does not load. `workerOpener` splits the work across workers; a browser worker is `@galeon/wallet-core/open-worker`. Before each scan the wallet seals a test message to the viewing key in the envelope layout, splits it with the same header parser a scan uses, and opens it through the chosen opener, with a copy whose bound header has another KEM id that must not open. A `workerOpener` also sends this test to every worker in its pool. A backend that fails this stops the restore with `opener` instead of showing an empty wallet.

Deposits and receipts the two sources report differently are compared field by field. A deposit of the wallet that differs, or whose source receipt differs, is set aside with reason `sources disagree`.

Registered keys are compared too, and one the sources report differently is in the `disputed` set that `reconcile` returns. Whoever pays an owner reads the viewing key from the vault.

The same keys can be registered twice. `recover` steps back from the expected rotation until the derived keys match the latest record.

Trees are built once per log, leaves first and each level after, and reused by `transactInputs` and `ragequitInputs` until history is appended.

An app that checks and scans the same history again and again can freeze its events, with everything in them. Then `verifyHistory`, `treesOf`, `vaultStateOf` and `scan` carry on from the last log that started with the very same events, and do only the work for what came after. The result is the same as from nothing, and `test/carry-on.test.ts` compares both. Events that aren't frozen are worked through each time. What a scan keeps stays in memory and goes away with the keys. `scan` keeps nothing when it gets an `opener`, and with `accounts` it opens no envelope twice but sorts the notes again.

## Scan

One envelope never stops a scan.

- An envelope that does not decrypt for the wallet belongs to someone else and is skipped.
- A note that opens its on-chain commitment for the wallet's owner is kept and counts in the balance. If its deposit, source or change history does not match public events, its provenance is unverified, with a reason. Change from an unverified note stays unverified.
- A deposit is the wallet's own only if its `funder`, the account that paid for it and authorised that commitment, is the owner address or one of the `accounts` passed to `scan` or `restore`. Who submitted the transaction doesn't matter, because a relayer can. A phrase alone cannot reveal other accounts, so without them such deposits count as received.
- A note received from someone else starts a new history. Verified then means only that its origin deposit exists. If it claims a source it is unverified, with reason `source`.
- Unverified notes, received notes and change from either can be spent but must never support a proof of source. `requireSourceProvable` enforces this.
- Only failures caused by an envelope count as "not ours" or "set aside". Any other error, such as an unusable viewing key, missing Web Crypto or an X25519 engine that breaks halfway, is thrown.
- A note that appears twice counts once, because both have the same nullifier. The second is set aside with reason `repeated note`.
- `mine` says whether a set-aside envelope opened with this wallet's key. If it didn't, nobody can say who it was for.
- `change` and `startValue` say whether a note is change and what the payment it started from was worth. They come from what the event spent, not from the envelope.
- A public exit (`exit`) marks its note as spent.
- Envelopes the wallet can't use (wrong length, version or KEM id, a value at or above the modulus, a note that does not open its commitment, another token) are set aside with their event position, output slot and a reason code. They never count in the balance. Reasons are fixed codes and never include envelope contents.
- `seal` checks only the commitment opening for `transfer` envelopes, so change keeps its input's history fields. `deposit` and `asp` envelopes are checked in full.

## Not included

- Proving and verification. Callers supply a `Prover`, such as the one in [`packages/prover`](../prover); `proveRequest` checks the public signals it returns.
- Fees, routes and settlement checks, which depend on the vault interface.
- Proof of source and the evidence packages from the research script.
- Account recovery, contracts and any UI.

## Scripts

```sh
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/wallet-core typecheck
pnpm --filter @galeon/wallet-core lint
pnpm --filter @galeon/wallet-core test
```

`WALLET_LARGE=1` adds a restore test on 10,000 generated payments (minutes). `pnpm --filter @galeon/wallet-core bench:restore -- --old <path to the old src/index.ts> 1000 10000` prints restore times for the old path and each new one; it is not run in CI. `bench:check` prints the time of a repeated check and scan.

The tests use a public test phrase, never for real funds: `ábaco` eleven times, then `abierto`.

## License

GPL-3.0-or-later.
