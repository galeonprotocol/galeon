# History service

Publishes the public history of one vault in fixed files, the same for everyone, so that a low-end
device doesn't have to read the chain from the start. It is one Node process with a folder on a disk,
and needs no database.

It is for test networks only, has had no security review, and isn't online. The app doesn't use it
yet. Nobody needs it to get money out: without it, a wallet reads the chain directly, as the app does
today.

It holds no keys and takes no question about a person, an address, a note or a position.

## What it serves

Everything is under `/v1/<chain>/<vault>/`, with the vault's address in lowercase.

| Path                | What it is                                                                       | Cached for |
| ------------------- | -------------------------------------------------------------------------------- | ---------- |
| `head.json`         | The vault, the block the history ends at, and the list of files                  | 10 seconds |
| `<sha256>.bin`      | A sealed piece, with 512 events from settled blocks. It never changes            | A year     |
| `tail-<sha256>.bin` | The events after the last sealed piece. A new one replaces it when events arrive | 10 minutes |
| `/health`           | How far behind the service is. At the root, outside that path                    | Not at all |

An old tail stays available for 15 minutes, for whoever is still reading, or until the service restarts. Any other path, and any path
with a `?`, gets a 404. A request that can't be answered yet gets a 503.

There are two streams. The **full** stream has every event, and the **compact** stream has 88 bytes
for each output. Piece `i` of both covers the same 512 events. The tail has one file, in the full
format, and a reader makes the compact entries from it.

Two services that follow the same vault make the same sealed pieces, byte by byte, because the places
where the history is cut depend only on the chain.

`/health` answers `{ "ok", "block", "blocksBehind", "secondsBehind" }`, with HTTP 200 while the last
published block is at most 10 minutes old and 503 otherwise. Use it for an alert and not to restart the
process, because a restart doesn't help when the node is down.

## Format

Numbers are big-endian. Hashes and `configId` are in hex without `0x`, and addresses have it.

### `head.json`

```json
{
  "format": "galeon-history-1",
  "chain": 84532,
  "vault": "0x…",
  "token": "0x…",
  "version": 1,
  "configId": "…",
  "startBlock": 79860830,
  "block": { "number": 79962914, "hash": "…" },
  "full": [{ "sha256": "…", "length": 361000, "count": 512 }],
  "compact": [{ "sha256": "…", "length": 45078, "count": 512 }],
  "tail": { "sha256": "…", "length": 2189, "count": 5 }
}
```

`length` is in bytes. `count` is the number of events, or of outputs in the compact stream. `tail` is
`null` when there is nothing after the last sealed piece. The history is complete up to and including
`block`. Every piece in `full` has 512 events.

### Start of every piece

| Bytes | Content                                                    |
| ----: | ---------------------------------------------------------- |
|     4 | `GLNH`                                                     |
|     1 | Format, `1`                                                |
|     1 | Stream: `1` full, `2` compact                              |
|     4 | Place of its first event in the whole history, from 0      |
|     4 | Leaf of its first output in the vault's state tree, from 0 |
|     4 | Count: events in a full piece, outputs in a compact one    |

### Full stream

After the start come the events, one after another. Each begins with 75 bytes:

| Bytes | Content                                                                            |
| ----: | ---------------------------------------------------------------------------------- |
|     1 | Kind: `1` registration, `2` deposit, `3` transaction 1x1, `4` 1x5, `5` public exit |
|     6 | Block number                                                                       |
|     4 | Log index in the block. For an event made from several logs, the last one          |
|    32 | Block hash                                                                         |
|    32 | Transaction hash                                                                   |

Then, by kind:

| Kind         | Content                                                                                                  |
| ------------ | -------------------------------------------------------------------------------------------------------- |
| Registration | Owner (20), nullifying key hash (32), authorization digest (32), viewing key (32)                        |
| Deposit      | Block time (8), funder (20), value (32), one output, then the approvals record: its length (2) and bytes |
| Transaction  | Block time (8), nullifier (32), amount paid out (32), then one or five outputs                           |
| Public exit  | Nullifier (32)                                                                                           |

An output is its commitment (32), the envelope's length (2) and the envelope. Its leaf isn't written,
because outputs take the leaves in order. Approvals aren't here: the vault keeps only their root, and
the list comes from the approvals file.

### Compact stream

After the start come 88 bytes for each output:

| Bytes | Content                                                                                |
| ----: | -------------------------------------------------------------------------------------- |
|    32 | The envelope's ephemeral key, its bytes 2 to 33                                        |
|    24 | Bytes 32 to 55 of its ciphertext: the amount (16), then the first 8 bytes of the token |
|    32 | The commitment                                                                         |

Then a list of the outputs to read in full: how many (4), and the place of each in this piece (4), in
order. Those are the ones whose envelope has another version, key type or size. Their first 56 bytes
are zero.

> **Not reviewed.** Reading part of a ciphertext without its tag is a use of the envelope format that
> has had no cryptographic review. Don't use it in the app before it has one.

With its viewing key, a wallet derives the envelope's key as HPKE does and decrypts those 24 bytes
with ChaCha20, from byte 32 of block 1. If the last 8 are the token's, the record is almost surely its
own. [`compact-hint.ts`](../../packages/wallet-core/test/compact-hint.ts) does this for the tests and
isn't exported.

**A match is only a hint until the whole envelope opens, and no match proves nothing.** ChaCha20 without its tag doesn't notice
changes, so anyone who alters the list can raise or lower an amount without any key. They can also hide a payment.
The vault keeps nothing to compare the compact stream with. Reading the full stream does compare it: the
reader makes each compact piece again from the events, and refuses a head where one differs.

## Reading it

`@galeon/wallet-core` has the reader. It takes the head and the files from any source, holds one piece
and the tail at a time, and refuses a file that is altered, missing, repeated, out of order or longer
than it should be.

```ts
import { parseHistoryHead, readHistory } from '@galeon/wallet-core'

const head = parseHistoryHead(text, identity, startBlock) // both from the wallet's own settings
for await (const events of readHistory(identity, head, fetchPiece, vault)) log.push(...events)
```

`fetchPiece(name, piece)` gives the bytes or a stream of them. `vault` is what a node says: its block
with the head's number, and the vault's summary at that block, asked by block hash with
`requireCanonical`. The reader refuses a head whose block isn't the node's, because a false number would
hide every event up to it. Use the events only after the loop ends without an error. Then read the blocks
after that one from the chain. On any error, read all of it from the chain.

A head says how much there is to download before anything is fetched, so a wallet can set its own limit.
With `vault`, the reader also stops as soon as there are more outputs, spent notes or owners than the
vault has.

Without `vault` the reader knows only that the files are the ones in the head. The server wrote the
head too.

## What it can and can't fake

This is for a wallet that gives the reader the block and the summary of a node that isn't the history
service.

| The service can't                                                                                 | because the vault's summary covers                          |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Hide, add, alter or reorder an output or its envelope                                             | The state tree and the running hash of outputs              |
| Change the block time of an output                                                                | The state tree                                              |
| Hide, add or reorder a spent note                                                                 | The count and running hash of nullifiers                    |
| Change an owner's current nullifying key hash or authorization, except by adding the field's size | The tree of registered owners                               |
| Pass off another vault's history                                                                  | The vault itself, and the identity in the wallet's settings |

The summary doesn't cover the rest, so a dishonest service can change it unnoticed:

- **The viewing key in a registration.** Whoever sealed a payment to a false one would lock the money
  out of reach. Take the key for a payment from the vault's own record, as the app does with
  `payeeKey`. A wallet that restores with a false one stops with `key digest`.
- **What kind of event made an output, and which spent note goes with it.** A private payment can pass
  for a deposit by anyone, of any amount, next to a public exit, and the other way round. So a wallet can
  be told that money it received was its own deposit, or that a payment was its change.
- **A deposit's funder, value and approvals record, and the amount a withdrawal paid out.** A wallet's
  balance comes from the envelopes and doesn't change. Where money came from does, so a claim about
  the source of funds needs the chain.
- **Transaction hashes, block numbers, block hashes and log indexes**, as long as they are in order, and
  the order between outputs, spent notes and registrations.
- **A registration that a later one of the same owner replaced**, whether it happened or not.

It can also serve an old history, which is true as far as it goes: the head says at which block it
ends. And it can stop answering. In both cases the wallet reads the chain.

The app trusts its node with all of this today. The service is one more party that could lie about it,
so an event that matters by itself is worth asking a node about.

The service itself believes its node. It compares everything with the vault's summary, which finds gaps
and mistakes, but a node that lies about both in agreement deceives it.

## What it learns

The service reads the method and the path of a request, and no header. It logs nothing about requests
and sets no cookies. Whoever runs it, its host and any cache in front of it can still see:

- the internet address, and whatever else the browser sends;
- the time;
- which files are asked for.

Every wallet asks for the same files if it reads a whole stream, so the files say nothing about whose
wallet it is. Some habits would change that:

- **Downloading only the full piece that has a match.** It tells the service that one of 512 events is
  this person's. Download the whole stream or none of it.
- **Downloading the full stream only after a match.** That alone says that this person has a payment. A
  dishonest service could garble part of the compact stream for one address, see whether the download
  still follows, and find the person's payments in a few visits. Read the full stream always or never,
  whatever the compact one says.
- **Working on one's own payments between two pieces.** The pause before the next request shows which
  piece had them. Download first, or keep the same pace.
- **Keeping files between visits.** The ones a browser doesn't ask for again tell when it was last
  there. A dishonest service could also give one person a head with files of their own, and know them
  again by what they don't ask for. Changing one of the fields above is enough to do that, and the
  wallet wouldn't notice. Reading the same head from a second source would show it.

## When something goes wrong

Nothing is published before the service has read its own files back, rebuilt the vault's state from
them and compared it with the vault's summary at that block. Until then, the last good history stays.

| What happens                          | What it does                                                                                                                                                                                                |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The node stops or refuses a range     | Waits longer each time, up to 10 minutes, and asks for fewer blocks                                                                                                                                         |
| The events don't match the vault      | Goes back to the last good history. If that fails too, reads the chain again from the start                                                                                                                 |
| A block that wasn't settled changes   | Writes a new tail. Sealed pieces have only settled blocks                                                                                                                                                   |
| A settled block changes               | The same as when the events don't match                                                                                                                                                                     |
| A record is longer than 65,535 bytes  | Publishes nothing more, and keeps reading the chain again from the start, every 10 minutes at most. The first test vault takes only envelopes and approvals records of 314 bytes, checked on 2 January 2027 |
| The disk is full                      | Keeps serving, and goes on when there is room                                                                                                                                                               |
| The process is killed while writing   | Each file is written under another name, synced and renamed, so there is never half a file                                                                                                                  |
| A file is missing or damaged at start | Serves nothing until it has read the chain again                                                                                                                                                            |

## Run it

It needs Node 26 and pnpm, at the repository's root:

```sh
pnpm install --frozen-lockfile
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/history build
cp apps/history/.env.example apps/history/.env
cd apps/history && node --env-file=.env dist/node.js
```

[`.env.example`](.env.example) explains each variable and has the first test vault's values. The
service asks the vault for its token, version, `configId` and first block. `dist` has everything it
needs to run, without `node_modules`.

To host it:

- Run one process for each folder, on a disk that stays between deployments. Without the disk it reads
  the chain again at each start.
- Choose `HISTORY_LOG_RANGE` as large as the node allows. A chain more than 20,000 ranges ahead is refused.
- Put HTTPS in front. A cache there is safe, because every path says how long it lasts, and it keeps
  downloads away from the process. The cache then sees what the service would.
- Turn off the host's request logs if you can, because the service can't.
- Limit requests by address at the host. The service itself only caps its connections, at 1,000, and closes the
  ones that stall.
- Use a node that answers calls at a recent block by its hash.

It was run on 2 January 2027 from its `dist` folder against the first test vault, with the public
node in the example. It published the vault's 5 events.

## Size and time

**Generated data.** Two in three outputs are deposits and one is a withdrawal. A thousand of them have
really sealed envelopes, and the longer histories repeat them, because every envelope has the same size
and takes the same work. Measured with `NODE_OPTIONS=--expose-gc pnpm --filter @galeon/history measure` on Node 26.15.1, on a
cloud server with a 2.3 GHz Intel Xeon. Nothing has been measured on a phone.

| Outputs | Files | Full, sealed | Compact, sealed |    Tail | `head.json` |
| ------: | ----: | -----------: | --------------: | ------: | ----------: |
|   1,000 |     3 |      0.36 MB |         0.05 MB | 0.34 MB |  under 5 kB |
|  10,000 |    39 |      6.79 MB |         0.86 MB | 0.19 MB |  under 5 kB |
| 100,000 |   391 |     69.67 MB |         8.79 MB | 0.11 MB |       40 kB |

| Outputs | Service: rebuild the state at a start | Wallet: read the full stream | Wallet: read the compact stream | Wallet: look for its own |
| ------: | ------------------------------------: | ---------------------------: | ------------------------------: | -----------------------: |
|   1,000 |                                 0.6 s |                  under 0.1 s |                     under 0.1 s |                    1.2 s |
|  10,000 |                                 5.9 s |                        0.3 s |                     under 0.1 s |                    9.9 s |
| 100,000 |                                49.8 s |                        2.0 s |                           0.3 s |                  103.3 s |

Reading held at most 2 MB of memory at a time, without keeping the events. A wallet that compares the
full stream with the vault also rebuilds the state, which takes about as long as it takes the service.

Times to read are from a local disk, without a network. The search uses plain JavaScript in one thread.

## Test

```sh
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/history test:coverage
pnpm --filter @galeon/history lint
pnpm --filter @galeon/history typecheck
```

The tests use a double of the node, with real envelopes from `wallet-core`'s generator and logs encoded
by viem from the vault's ABI. They compare what the service gives with what the app's own code reads
from the same chain. The reader's tests are in `packages/wallet-core/test/history-reader.test.ts`.

## Where the code is

The service decodes the vault's logs with the app's own code, imported in [`src/vault.ts`](src/vault.ts)
and nowhere else, so the two can't disagree about what a log says. That code is pure and has no screens.
If a third part needs it, it should move to a package of its own.

The format is in `wallet-core`, in `src/history-pieces.ts`, and the reader in `src/history-reader.ts`.
The service checks its own files with that reader.
