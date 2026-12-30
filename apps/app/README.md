# @galeon/app

The recipient app: a person creates a wallet, receives a payment and withdraws all or part of it. It is made for low-end Android devices and speaks Spanish and English.

> **For a test network only.** Every screen says so. The proofs are real, but anyone who built the proving keys could forge one. Nothing here has had a security review. Do not use it with real funds.

Nothing is stored. The keys live in memory, so closing or reloading the page ends the wallet, and the browser asks before that happens. The recovery phrase is never shown, because this version can't restore a wallet from it.

## Run it

The app talks to a deployed vault and has no other mode. Until `src/chain/deployment.ts` has one, `build:demo` and `dev:demo` stop and say so. The tests don't need it.

You need Node 26, [rustup](https://rustup.rs) and `wasm-bindgen-cli` 0.2.130, and the circuit files and test keys of [`packages/circuits`](../../packages/circuits/README.md#download-the-other-files). They are the keys the vault verifies with. The app takes their hashes from the repository and refuses other files.

```bash
pnpm install --frozen-lockfile
pnpm --filter @galeon/prover build:wasm
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/prover build
pnpm --filter @galeon/app build:demo
pnpm --filter @galeon/app preview
```

Open <http://localhost:4173>. `pnpm --filter @galeon/app dev:demo` serves the source with live changes instead.

These scripts are `build:demo` and `dev:demo`, and there is no `test`, because the repository-wide `build`, `dev` and `test` run without the circuit files or Rust.

### Connect a vault

`src/chain/deployment.ts` is the only file to fill in. It needs two things:

- `network`: the chain, the addresses, the deployment block, and the RPC, approvals and sender addresses. The file has an example.
- `binding`: how the contract encodes its calls, events and errors, from its exported ABI. Copy the ABI into `src/chain`, because the published build only takes the app's own files. `src/chain/binding.ts` lists every function.

This reads the vault as the app does and sends nothing:

```bash
pnpm --filter @galeon/app organisation check
```

It checks the chain, the vault's summary, its events and an owner record. Without any registration yet, a wrong start block goes unnoticed. It can't check the token, the version, `configId`, the approvals and sender addresses, or how calls and errors are encoded. The first payment and withdrawal do that.

`readTag` is how settled a block must be before the app believes it: `latest`, `safe` or `finalized`. `latest` can still change, so it is for test networks only.

### The font of the titles

Titles and digits use Switzer, as the site does. Its [license](https://www.fontshare.com/licenses/itf-ffl) lets us host the official files on our own site and forbids passing them on, so they are not in this repository. This downloads and checks them:

```bash
pnpm --filter @galeon/app fonts
```

It is optional. Without the files, Atkinson Hyperlegible Next sets everything. A build that contains Switzer is for our own site: don't publish it or give it to others.

### On a phone over USB

Turn on USB debugging on the phone and connect it. With `preview` running, forward the port:

```bash
adb reverse tcp:4173 tcp:4173
```

Then open `http://localhost:4173` in Chrome on the phone. Use `localhost` and not the computer's network address, because browsers only isolate secure pages.

### Pay a person

The organisation's side is a script. Its keys are test accounts and come from the environment:

| Variable               | Account                                            |
| ---------------------- | -------------------------------------------------- |
| `GALEON_PAYER_KEY`     | Holds the test USDC and pays people                |
| `GALEON_PUBLISHER_KEY` | Publishes approvals                                |
| `GALEON_APPROVAL_SEED` | 32 bytes for the key that opens approval envelopes |

```bash
pnpm --filter @galeon/app organisation last
pnpm --filter @galeon/app organisation pay 0x… 75
pnpm --filter @galeon/app organisation approve 0x…
```

`last` prints the address that registered most recently. Anyone can register, so compare it with the code on the person's phone before paying it. `pay` prints the transaction that `approve` needs. If a payment may have gone through without an answer, the script says so and names the transaction. Look it up before paying again.

`approve` writes the list of approvals to `apps/app/approvals.json`, and `preview` serves it.

A person's wallet can't pay network fees, so the app hands each call to the relay of `apps/relay`, whose address is `senderUrl`. The relay answers only at `/` and `/status`. If its address has a path, such as `/relay`, the host has to remove the path before it passes the request on. The app's origin must be one of the relay's `RELAY_ORIGINS`. A browser hides the answer to any other origin, and the app then says that it doesn't know what happened.

### Put it online

One folder goes to [Vercel](https://vercel.com/docs/cli/deploy) as it is, with the app and the list of approvals. The app is built here, because the host has no Rust and no circuit files.

```bash
pnpm --filter @galeon/app host:app
```

It writes `apps/app/hosting/app`, with the headers in `vercel.json`, and sends nothing. It needs `apps/app/approvals.json`. For a new vault, write `{"leaves":[]}` there. A maintainer publishes the folder with this, which asks for the project the first time:

```bash
vercel deploy --prod --cwd apps/app/hosting/app
```

After every `approve`, put the new list in the folder and publish it again. This replaces only the list, so the app online stays the one that was tested. Until then the app shows that money as waiting.

```bash
pnpm --filter @galeon/app host:approvals
```

- The address of the app goes in the relay's `RELAY_ORIGINS`, and `approvalsUrl` is `/approvals.json`. If the list moves to a service of its own, only that setting changes.
- Download the title font before building, if the published app should have it.
- The host sees the address and the time of every visit. Check its request logs before inviting anyone.

### Isolation

arkworks needs threads, and browsers give threads only to isolated pages. `vite.config.ts` and the folder for the host send `Document-Isolation-Policy: isolate-and-credentialless` with every file. Any other server has to send it too. Android needs Chrome 146 or later. Without isolation the app still works, with snarkjs.

`document.getElementById('app').dataset.engine` says which engine is in use.

## Structure

| Folder       | What it holds                                                                      |
| ------------ | ---------------------------------------------------------------------------------- |
| `src/ui`     | Screens, with the text in `texts` and the styling in `styles`                      |
| `src/app`    | `App`: the state the screens draw and the methods they call. No text and no markup |
| `src/wallet` | The open wallet, the choice of notes and a withdrawal from start to finish         |
| `src/vault`  | What the app needs from a vault, and how long it waits for one                     |
| `src/chain`  | A deployed vault over RPC, and `deployment.ts`, which says which one               |
| `scripts`    | The organisation's side of a test network, and the checks of the published build   |
| `test`       | The tests, with a vault double in `test/double`. None of it can be published       |

A new language is one more file in `src/ui/texts`, with the same entries as `es.ts`. In every text, `|` marks where a line may break.

Vite builds the app into static files, because it has no server and no pages to render ahead. Preact draws the screens. It is one small dependency, which matters on a slow phone.

## How a withdrawal behaves

- "Todo" is the default. The circuit spends one payment at a time, so several payments take several proofs, sent one after the other to the same address.
- Before saying "done" to a withdrawal of several payments, or stopping, the app looks in the vault for each one again, because the chain can drop a recent block. One that is gone is sent again, with the same note.
- An amount uses the smallest payment that covers it. If a withdrawal takes several transfers, the review says how many, and that anyone can see where they go.
- Received payments under 1 USDC, and what is left of them, are not used for "Todo" or for an amount, because each payment takes its own proof and transfer. The form shows them apart, and the person can add them. If an amount needs them, the app says so. `src/wallet/settings.ts` sets the limit.
- Before each send, the app looks in the vault for an earlier one. If the answer is lost, it looks again and sends the same proof, so nothing is paid twice.
- A withdrawal whose answer was lost stays open until the vault shows it, or shows a block past its deadline of 30 minutes. Until then the only button is "Revisar ahora". It can send again, but only the same payment, which the vault takes once, and with the same deadline.
- While the relay says `pending`, the app keeps asking. After `expired`, or no answer or a passing error to the call itself, it hands over the same call again, which the relay pays once. After 100 seconds, or three requests in a row without an answer, it stops. Then it looks in the vault, for a withdrawal and for a new wallet's registration.
- When the relay says `reverted` or `would_revert`, the app reads the vault, and makes a new proof of the same note if the old one is stale. It doesn't go by the receipt alone, because the relay's transaction succeeds even when the call inside it fails.
- The app says that nothing was sent only when the relay answers `bad_request`, `too_large`, `call_not_allowed` or `origin_not_allowed` to the first request, when it stopped before handing the call over, or when what it reads from the vault shows it. A transaction that failed doesn't count, because the call could still land in another one.
- The change names the destination, so a withdrawal to one address is never taken for one to another.
- "Todo" sends the amount on the form. If the balance changes meanwhile, the app shows the new amount and asks again.
- After a withdrawal, and whenever the person goes home, the old balance is hidden until it is read again. A node that is behind doesn't bring back money the app already saw leave. One up to ten minutes behind doesn't hide a payment it already showed.
- Every wait ends: two minutes for a read and a little over four for a call that was sent. `src/vault/limits.ts` sets both.
- A payment sealed to this person that the wallet can't use is mentioned and stays out of the balance. An envelope that opens for nobody is not mentioned, because it could be for anyone.
- If the vault changed while the proof was being made, the app proves again once, with the same note. After a second time it stops and asks.
- On a network, a call is tried before it is sent, so a refusal costs nothing. Once sent, a withdrawal without a receipt counts as unknown, because it can still land.
- What the app reads must match the vault's summary at the same block: notes, envelopes, spent notes and registered owners. The summary comes from the same endpoint, so this finds gaps and mistakes. It doesn't replace an endpoint you trust.
- A withdrawal is done only when the vault shows it, whatever the sender answered. With `latest`, the chain can still drop its block, and then the money is back in the balance. With `readTag` set to `safe` or `finalized` that takes many minutes, and until then the app says it doesn't know.
- The circuit files, about 29 MB, start to download once the wallet is created, and the screen doesn't wait for them. If that fails before a withdrawal needs them, the withdrawal downloads them. A withdrawal already waiting for them stops, and trying again downloads them. A slow download carries on while data keeps coming. After 30 seconds without any, it is tried once more, and then the withdrawal stops with the money in place. The files are gone when the page closes.
- A circuit file with the wrong hash is refused, and the money stays in the balance. The hashes are fixed when the app is built.

## Tests

```bash
pnpm --filter @galeon/app test:coverage
pnpm --filter @galeon/app test:browser
```

Every proof in both is real. There is no contract to test against yet, so `test/double` has a vault that checks proofs and signatures for real, behind JSON-RPC, with an encoding of its own. The network double in `test/unruly-vault.ts` drops, delays and reorders answers from a seed, and checks that what left the vault is what the person was told. `PAID_ONCE=101-200` before the first command tries other seeds. `test:browser` builds the app and goes through its screens in Chrome, against that vault over HTTP, with a dropped connection, an altered key file and a higher limit for small payments. The coverage report leaves out `src/ui`, which only that test runs.

`test/relay` runs the app's sender against the relay's own server, bundler and paymaster on a local chain. It is skipped while `apps/relay` isn't on the same branch, in CI too. Another checkout works too, once its relay's local chain is installed:

```bash
RELAY_FOLDER=/path/to/apps/relay pnpm --filter @galeon/app exec vitest run test/relay
```

The published build checks what ends up in it: the code, the files the code refers to and the ones in `public`. It stops if one comes from `test` or `scripts`, if a name in `src` says it stands in for something, or if `public` holds anything but the prover, the withdrawal's circuit and the title font. `test/published-build.test.ts` tries each.
