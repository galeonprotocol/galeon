# Shared test vectors

Fixed values for a vault contract and `@galeon/wallet-core`, so both can be shown to agree before they meet on a network. They are plain JSON and need nothing from this repository to read.

> **Prototype.** The formats are not final and have had no security review. The keys come from a public test phrase and the proofs from throwaway test keys. Never use either with real funds.

## Reading them

- Numbers are decimal strings, sizes and indexes included. Addresses, hashes and other bytes start with `0x`. The two older files differ: `calls.json` and `keys.json` also have plain JSON numbers, as chains in `code.json`, `calls.json` shortens the zero address to `0x0`, and `keys.json` writes addresses in decimal and `pub` without `0x`.
- An address counts as the integer it spells wherever it is hashed or used as a signal.
- `r` is the order of the BLS12-381 scalar field, `modulus` in `poseidon.json`. Hash inputs and signals are below it. A larger one is refused, never reduced. The one exception is a context, which is a Keccak-256 hash modulo `r`.
- Everything is big-endian.

All files except `keys.json` and `code.json` describe one vault, `vault` in `notes.json`. Its chain and address are part of every context, so a contract under test has to run at that address and chain id.

| File                 | What it holds                                                                                  |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| `poseidon.json`      | Poseidon of one to four inputs, the note tag, and inputs that are refused                      |
| `notes.json`         | The vault, four owners with their keys, and six notes with every hash on the way               |
| `registrations.json` | The message and signature that register three of the owners                                    |
| `trees.json`         | Leaves, roots at sizes 0 to 5 and membership paths of the three trees                          |
| `envelopes.json`     | Encrypted notes with their header and associated data, and envelopes that a wallet refuses     |
| `signals.json`       | The calls: what each one says, its context and its public signals in order                     |
| `proofs.json`        | A real proof for each call, and altered copies of one                                          |
| `refusals.json`      | Calls a vault has to refuse, and why                                                           |
| `calls.json`         | Contexts with fees and five outputs, the running hashes, and the signature that registers keys |
| `keys.json`          | Wallet keys in several vaults                                                                  |
| `code.json`          | Codes to get paid on three networks, and codes to refuse. Written by `code.py`                 |

## Formats

`H` is Poseidon on that field, with exponent 5, 8 full and 56 partial rounds. The state is one element longer than the inputs: it starts as zero and then the inputs, and the hash is its first element at the end. The round constants and the matrix come from the [paper's](https://eprint.iacr.org/2019/458) generator, for a 255-bit prime field, that width and those rounds. [`poseidon.py`](poseidon.py) makes them in 30 lines.

`noteTag` is `H` of the ASCII bytes `privacy_pools_note` read as one integer.

| Value               | Formula                                                                             |
| ------------------- | ----------------------------------------------------------------------------------- |
| `noteAddressHash`   | `H(owner, secret)`                                                                  |
| `precommitment`     | `H(noteAddressHash, token, value, 0)`                                               |
| `label`             | `H(precommitment, depositSecret)`. Change keeps the label of the note it comes from |
| `commitment`        | `H(precommitment, label)`                                                           |
| `nullifier`         | `H(nullifyingKey, commitment)`                                                      |
| `nullifyingKeyHash` | `H(nullifyingKey)`                                                                  |
| `authDigest`        | `H(0, revocationKey)`                                                               |
| Keystore leaf       | `H(owner, nullifyingKeyHash, authDigest)`                                           |
| State leaf          | `H(noteTag, commitment, time)`, with the block time of the call that made the note  |
| Approved leaf       | `H(label)`                                                                          |

**Trees.** Each one is a LeanIMT: a parent is `H(left, right)`, and a node without a right neighbour goes up unchanged. An empty tree has root 0 and a tree of one leaf has that leaf as its root. `maxDepth` is the most the circuits take: 18 for the keystore, 22 for the state and 18 for the approved payments, which the circuits call the association set.

In `paths`, `position` is where the leaf is in the tree. `index` is what the circuit takes: bit `i` says that sibling `i` is on the left, and levels without a sibling are skipped, so it can differ from `position`. `siblings` is filled with zeros up to `maxDepth`, and `depth` counts the real ones. `replaced` is the keystore after its first owner registers new keys, which take the place of the old leaf.

**Contexts.** `hash` is Keccak-256 over 32-byte words, starting with the Keccak-256 of a tag, and `context` is `hash` modulo `r`. A deposit's `hash` is also the nonce of its token authorization. The wallet refuses a context of 0.

| Tag                   | Words after it                                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Galeon/deposit/1`    | chain, vault, `configId`, `funder`, `commitment`, `value`, `fee`, `feeRecipient`, `deadline`, deliveries                                                     |
| `Galeon/transact/1`   | chain, vault, `configId`, shape as `256 * inputs + outputs`, `destination`, `amountOut`, `fee`, `feeRecipient`, `adapter`, `quoteId`, `deadline`, deliveries |
| `Galeon/deliveries/1` | Keccak-256 of each envelope, in order. A deposit has `envelope`, then `aspEnvelope`                                                                          |

**Terms.** `amountOut` is everything that leaves the vault, fee included, so `fee` can't be above it. Amounts are below 2^128. From the block time `deadline` on, a call is refused.

**Signals.** `order` names them. They have to say what the call and the vault do, because the context alone doesn't prove it: whoever makes the call chooses its terms.

| Circuit        | Signal                                            | Equals                                                                       |
| -------------- | ------------------------------------------------- | ---------------------------------------------------------------------------- |
| `deposit`      | `outputCommitment`, `value`                       | The terms `commitment` and `value`                                           |
| `deposit`      | `tokenId`                                         | The vault's token                                                            |
| `transact_1x1` | `amountOut`                                       | The term of that name                                                        |
| `transact_1x1` | `tokenIdOut`                                      | The vault's token. If `amountOut` is 0, this wallet always proves 0          |
| `ragequit`     | `tokenId`                                         | The vault's token                                                            |
| `ragequit`     | `commitment`                                      | A note the vault made. This proof has no state root, so it doesn't show that |
| All with one   | `context`                                         | The context of the terms                                                     |
| All with one   | `stateRoot`, `keystoreRoot`, `associationSetRoot` | Roots of the vault's own trees                                               |

**Running hashes.** `spent` and `delivered` in `calls.json` start as 32 zero bytes. Each step is the same tagged hash, over the hash so far and then one record: `Galeon/spent/1` with the nullifier, and `Galeon/delivered/1` with the leaf's position, its commitment and the Keccak-256 of its envelope.

**Registrations.** EIP-712. `fields` has the message's fields in order, with their types, and `signature` is the owner's. `domain` has the four fields it shows and no others. An owner's `pub` in `notes.json`, the X25519 public key that envelopes are sealed to, is `viewingKey` here.

**Envelopes.** 314 bytes: the header (version `02`, KEM id `01`, `enc`, `nonce`) and 248 bytes of ciphertext. The associated data is the chain (32 bytes), vault (20), `roleId` (1), `slot` (2), `commitment` (32) and header (66). A contract hashes envelopes and can't open them. A wallet does, with HPKE (RFC 9180) in base mode: DHKEM(X25519, HKDF-SHA256), HKDF-SHA256, ChaCha20-Poly1305 and `info`. The approver's key pair is DeriveKeyPair of `approverSeed`. The owners' private viewing keys aren't in the files; the test derives them from the public test phrase.

`plaintext` is the secret (32 bytes), value (16), token (20), label (32), precommitment of the first deposit (32), its deposit id (32), source transaction (32) and index (4), and the commitment of the note it is change of, or 0 (32). For the approver, the first field is the deposit secret and the last one the `noteAddressHash`.

**Proofs.** `bytes` is 512 bytes, as snarkjs 0.8.0 prints a BLS12-381 proof for an EVM verifier and as the precompiles of [EIP-2537](https://eips.ethereum.org/EIPS/eip-2537) take points. Each coordinate is 64 bytes, of which the first 16 are zero:

| Bytes      | Contents                    |
| ---------- | --------------------------- |
| 0 to 127   | `A`: x, y                   |
| 128 to 383 | `B`: x.c0, x.c1, y.c0, y.c1 |
| 384 to 511 | `C`: x, y                   |

`a`, `b` and `c` are the same numbers in decimal. The verification keys are in [`packages/circuits/keys`](../../../circuits/keys), and [their README](../../../circuits/README.md#verification-keys) says how to read them.

## Running the calls

1. Register `alice`, `bob` and `carol`, in that order, with `registrations.json`, before its `deadline` and with a keystore at the address it names. Their keystore root is the one at size 3.
2. Send the three deposits, each at its block `time`, because the time is part of the state leaf.
3. Approve the three labels. The root is the one at size 3.
4. Send `withdraw` or `ragequit`. They spend the same note, so only one can pass.

In `signals.json`, a call with `after` has to be accepted once those calls were. The ones without it are never accepted: they are there for `refusals.json`, with real proofs. `spends` and `makes` name notes. `leaves` and `roots` say what each proof was made against, by position in `entries` of `trees.json`.

A refusal is the call named `call`, sent after the calls in `after`, at the block time `time`, with these changes:

- `terms`: only the fields that change. `context` is what the changed terms give.
- `signals`: the full list, in place of the call's.
- `proof`: the name of another proof, in `proofs` or `altered`.

The registrations and approvals of steps 1 and 3 are in place for all of them, also when `after` is empty.

| `reason`       | What is wrong                                                                 |
| -------------- | ----------------------------------------------------------------------------- |
| `noncanonical` | A signal is at or above `r`                                                   |
| `deadline`     | The block time is the call's deadline                                         |
| `terms`        | The proof is valid, but a signal differs from what the call or the vault says |
| `spent`        | The nullifier was used before                                                 |
| `root`         | The proof is valid, against a root the vault never had                        |
| `note`         | The proof is valid, for a note the vault never made                           |
| `context`      | The terms of the call don't give the context in the signals                   |
| `proof`        | The proof doesn't verify, or isn't made of points in the right groups         |

These are not the contract's error names. A call can be wrong in more than one way: the same withdrawal sent twice also has an old state root, and a signal plus the modulus can also differ from the terms. Any refusal will do there.

## What they don't cover

Passing every vector doesn't show that a contract is complete. These have no case here:

- A `fee` above `amountOut`, an amount of 2^128 or more, and a context of 0.
- `tokenIdOut` or a public exit's `tokenId` that names another token.
- `B` and `C` off the curve, outside the subgroup or badly encoded. Only `A` is altered that way.
- A call with a `fee`, `feeRecipient`, `adapter` or `quoteId` other than zero, or another shape. Only the contexts in `calls.json` have them.
- A public exit or a withdrawal that spends change. Notes made by a withdrawal count as notes the vault made.
- Registrations to refuse: another signer, a used nonce, a late signature.

The wallet leaves some rules to the vault, so the vectors don't decide them. Among them are whether an older root is accepted, whether a withdrawal can pay out nothing, whether a commitment can repeat, whether a deposit's `fee` is part of `value`, and who may send a public exit and where it pays. If older roots are accepted, the wallet's default history check still works, but its `full` mode, kept for debugging, refuses them.

## Making them again

`shared.py` writes every file in the first table except `proofs.json`, `calls.json`, `keys.json` and `code.json`. It uses Python's standard library and Foundry's `cast`, makes Poseidon's constants from the paper's generator, and shares no code with the package. `--check` compares the files with a new calculation. From this package's folder, `packages/wallet-core`:

```bash
python3 test/vectors/shared.py --check
```

Without `--check` it writes them.

`proofs.ts` makes the proofs from the wallet's own inputs, with the [downloaded test keys](../../../circuits/README.md#download-the-other-files). It is needed when `signals.json` or the keys change. From the repository root:

```bash
pnpm --filter @galeon/wallet-core exec tsx test/vectors/proofs.ts "$PWD/packages/circuits/.work/keys"
```

After writing any file, run `pnpm exec prettier --write packages/wallet-core/test/vectors`.

`vectors.test.ts` and `vector-calls.test.ts` compare the files with this package, verify the proofs from their 512 bytes, and send every call and refusal to a small vault double.
