# @galeon/wallet-core

Wallet logic for the 2027 Galeon vault: keys from a seed phrase, notes, encrypted note envelopes, scan and restore from public events, and witness inputs for the Privacy Pools v2 circuits on BLS12-381.

> **Prototype.** The note and envelope format is not final and may change without a migration path. This code has had no security review. The Poseidon constants for BLS12-381 have not been reviewed. Do not use it with real funds.

It is a TypeScript port of the note format script in `research/2027/note-format`, moved to the BLS12-381 scalar field. It has no contract ABI, no RPC client and no prover.

## Use

```ts
import { deriveKeys, planDeposit, seal, restore, MemoryEventSource } from '@galeon/wallet-core'

const config = { chain: 31337n, vault: 101n, token: 102n, version: 1n }
const keys = await deriveKeys(phrase, config, { index: 0, rotation: 0 })
const plan = planDeposit(keys, 1_000_000n, 0n)
```

Chain, vault, token and version are always passed in. Nothing is global.

## Modules

| Module               | Contents                                                                                                         |
| -------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `field`              | Field modulus, canonical checks (wire values are rejected, never reduced), Poseidon, note tag                    |
| `config`             | Vault configuration, the chain and vault domain, deposit ids                                                     |
| `phrase`, `keys`     | Spanish and English phrases, owner address, nullifying, revocation and viewing keys, note secrets, search limits |
| `notes`              | Commitment, nullifier, deposit plans, change and payout outputs                                                  |
| `envelope`           | HPKE envelopes: seal, open and every rejection                                                                   |
| `events`             | Neutral event shapes, the `EventSource` interface and an in-memory source                                        |
| `history`, `trees`   | Replay of finalized events, the keystore, association set and state trees, snapshots                             |
| `scan`, `restore`    | Note discovery, balance and spent set, owner and rotation recovery, two-source restore                           |
| `circuits`, `prover` | Inputs and expected public signals for `deposit`, `transact_1x1` and `ragequit`; the `Prover` interface          |

## Derivation

- Owner key: BIP-32 path `m/44'/60'/(1000 + version)'/0/index`.
- Application key: HKDF-SHA256 of the BIP-39 seed with salt `GALEON/PPv2/` followed by the version as 8 bytes, and info `galeon-app-v1`.
- Owner indexes 0 to 3, revocation rotations 0 to 15 and grant programs 0 to 15.
- Secret keys stay in private fields. They are left out of JSON, structured clones and console output. The seed and phrase are not kept.

## Restore

`restore` reads the same height range from two event sources. It rejects a range that differs in length (`incomplete range`), a range that does not end at the trusted checkpoint (`snapshot mismatch`), sources that disagree on any envelope (`envelope mismatch`) and a history that does not replay. It then finds every owner index of the phrase and its latest rotation, and scans for its notes. Envelope contents never make the history check fail.

## Scan

One envelope never stops a scan.

- An envelope that does not decrypt for the wallet belongs to someone else and is skipped.
- A note that opens its on-chain commitment for the wallet's owner is kept and counts in the balance. If its deposit, source or change history does not match public events, its provenance is unverified, with a reason. Change from an unverified note stays unverified.
- Deposit events carry the `depositor`, the account that submitted the deposit, separate from the `funder`, the account whose tokens paid for it. A deposit is the wallet's own only if its depositor is the owner address or one of the `accounts` passed to `scan` or `restore`, such as the account the user deposits from. A phrase alone cannot reveal those other accounts, so without them such deposits count as received.
- A note received from someone else starts a new history. Verified then means only that its origin deposit exists. If it claims a source it is unverified, with reason `source`.
- Unverified notes, received notes and change from either can be spent but must never support a proof of source. `requireSourceProvable` enforces this.
- Only failures caused by an envelope count as "not ours" or "set aside". Any other error, such as an unusable viewing key or missing Web Crypto, is thrown.
- Envelopes the wallet can't use (wrong length or version, a value at or above the modulus, a note that does not open its commitment, another token) are set aside with their event position, output slot and a reason code. They never count in the balance. Reasons are fixed codes and never include envelope contents.
- `seal` checks only the commitment opening for `transfer` envelopes, so change keeps its input's history fields. `deposit` and `asp` envelopes are checked in full.

## Not included

- Proving and verification. Callers supply a `Prover`; `proveRequest` checks the public signals it returns.
- Fees, routes and settlement checks, which depend on the vault interface.
- Proof of source and the evidence packages from the research script.
- Account recovery, contracts and any UI.
- Indexed lookups for scanning. Each note searches every deposit and receipt, so scan time grows with the square of the number of deposits (about 0.7 s for 300 own deposits on a laptop).

## Scripts

```sh
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/wallet-core typecheck
pnpm --filter @galeon/wallet-core lint
pnpm --filter @galeon/wallet-core test
```

The tests use a public test phrase, never for real funds: `ábaco` eleven times, then `abierto`.

## License

GPL-3.0-or-later.
