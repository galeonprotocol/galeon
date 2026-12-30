# @galeon/app

The recipient app: a person creates a wallet, receives a payment and withdraws all or part of it. It is made for low-end Android devices and speaks Spanish and English.

> **Demo.** The vault, the payer and the approval service are simulated inside the page, and every screen says so. The proofs are real, but anyone who built the proving keys could forge one. Nothing here has had a security review. Do not use it with real funds.

Nothing is stored. The keys live in memory, so closing or reloading the page ends the wallet, and the browser asks before that happens. The recovery phrase is never shown, because this version can't restore a wallet from it.

## Run it

You need Node 26, [circom](https://docs.circom.io/) 2.2.3, [rustup](https://rustup.rs) and `wasm-bindgen-cli` 0.2.130. The first two commands make throwaway circuits and keys, which took about five minutes on an M4 Max.

```bash
npm ci --ignore-scripts --prefix research/2027/bls12-381
node research/2027/bls12-381/build.mjs deposit transact_1x1
pnpm install --frozen-lockfile
pnpm --filter @galeon/app circuits
pnpm --filter @galeon/prover build:wasm
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/prover build
pnpm --filter @galeon/app build:demo
pnpm --filter @galeon/app preview
```

Open <http://localhost:4173>. `pnpm --filter @galeon/app dev:demo` serves the source with live changes instead.

These scripts are `build:demo` and `dev:demo`, and there is no `test`, because the repository-wide `build`, `dev` and `test` run without circuits or Rust.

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

### On a test network

The app can talk to a deployed vault instead of the simulated one. That needs the contract's exported ABI in `src/chain/abi.ts`. The ABI is in [`packages/vault-abi`](../../packages/vault-abi), but the app doesn't use it yet and no vault is deployed, so this part has run only against a test double.

`apps/app/network.json` says where the vault is. Git ignores it. With it in place, `build:demo` builds for that network and every screen says "red de pruebas".

```json
{
  "chain": 84532,
  "vault": "0x…",
  "token": "0x…",
  "keystore": "0x…",
  "version": 1,
  "configId": "0x…",
  "startBlock": 0,
  "readTag": "latest",
  "rpcUrl": "https://…",
  "logRange": 2000,
  "approvalsUrl": "/approvals.json",
  "senderUrl": "/send"
}
```

`readTag` is how settled a block must be before the app believes it: `latest`, `safe` or `finalized`. `latest` can still change, so it is for test networks only.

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

A person's wallet can't pay network fees, so the app posts each call to `senderUrl` as `{to, data}` and expects `{tx}` or `{error}`. That service is separate.

### Isolation

arkworks needs threads, and browsers give threads only to isolated pages. `vite.config.ts` sends `Document-Isolation-Policy: isolate-and-credentialless` with every file. Any other server has to send it too. Android needs Chrome 146 or later. Without isolation the app still works, with snarkjs.

`document.getElementById('app').dataset.engine` says which engine is in use.

## Structure

| Folder       | What it holds                                                                            |
| ------------ | ---------------------------------------------------------------------------------------- |
| `src/ui`     | Screens, with the text in `texts` and the styling in `styles`                            |
| `src/app`    | `App`: the state the screens draw and the methods they call. No text and no markup       |
| `src/wallet` | The open wallet, the choice of notes and a withdrawal from start to finish               |
| `src/vault`  | What the app needs from a vault, the simulated one and the proof check                   |
| `src/chain`  | A deployed vault over RPC, and the place where the contract's ABI goes                   |
| `src/demo`   | The simulated organisation, its approval service and the phone's connection to the vault |

A new language is one more file in `src/ui/texts`, with the same entries as `es.ts`. In every text, `|` marks where a line may break. A contract replaces `simulated-vault.ts` behind the `Vault` interface.

Vite builds the app into static files, because it has no server and no pages to render ahead. Preact draws the screens. It is one small dependency, which matters on a slow phone.

## How a withdrawal behaves

- "Todo" is the default. The circuit spends one payment at a time, so several payments take several proofs, sent one after the other to the same address.
- An amount uses the smallest payment that covers it.
- Received payments under 1 USDC, and what is left of them, are not used for "Todo" or for an amount, because each payment takes its own proof and transfer. The form shows them apart, and the person can add them. If an amount needs them, the app says so. `src/wallet/settings.ts` sets the limit.
- Before each send, the app looks in the vault for an earlier one. If the answer is lost, it looks again and sends the same proof, so nothing is paid twice.
- A withdrawal whose answer was lost stays open until the vault shows it, or shows a block past its deadline of 30 minutes. Until then the only button is "Revisar ahora". It can send again, but only the same payment, which the vault takes once, and with the same deadline.
- The app says that nothing was sent only when the sender, or what it reads from the vault, shows that. A transaction that failed doesn't count, because the call could still land in another one.
- The change names the destination, so a withdrawal to one address is never taken for one to another.
- "Todo" sends the amount on the form. If the balance changes meanwhile, the app shows the new amount and asks again.
- After a withdrawal, and whenever the person goes home, the old balance is hidden until it is read again. A node that is behind doesn't bring back money the app already saw leave. One up to ten minutes behind doesn't hide a payment it already showed.
- Every wait ends: two minutes for a read and three for a call that was sent. `src/vault/limits.ts` sets both.
- A payment sealed to this person that the wallet can't use is mentioned and stays out of the balance. An envelope that opens for nobody is not mentioned, because it could be for anyone.
- If the vault changed while the proof was being made, the app proves again once, with the same note. After a second time it stops and asks.
- On a network, a call is tried before it is sent, so a refusal costs nothing. Once sent, a withdrawal without a receipt counts as unknown, because it can still land.
- What the app reads must match the vault's summary at the same block: notes, envelopes, spent notes and registered owners. The summary comes from the same endpoint, so this finds gaps and mistakes. It doesn't replace an endpoint you trust.
- A withdrawal is done only when the vault shows it, whatever the sender answered. With `readTag` set to `safe` or `finalized` that takes many minutes, and until then the app says it doesn't know.
- The circuit files, about 29 MB, start to download once the wallet is created, and the screen doesn't wait for them. If that fails before a withdrawal needs them, the withdrawal downloads them. A withdrawal already waiting for them stops, and trying again downloads them. A slow download carries on while data keeps coming. After 30 seconds without any, it is tried once more, and then the withdrawal stops with the money in place. The files are gone when the page closes.
- A circuit file with the wrong hash is refused, and the money stays in the balance. The hashes are fixed when the app is built.

## Tests

```bash
pnpm --filter @galeon/prover build:native
pnpm --filter @galeon/app test:coverage
pnpm --filter @galeon/app test:browser
```

Every proof in both is real. The first command builds the prover as a program that makes them on one core. Without it, snarkjs makes them, with several times the work. In CI the tests stop without it. snarkjs verifies them either way. The tests of `src/chain` put the simulated vault behind JSON-RPC, with an encoding of their own. The network double in `test/unruly-vault.ts` drops, delays and reorders answers from a seed, and checks that what left the vault is what the person was told. `PAID_ONCE=101-200` before the first command tries other seeds. `test:browser` builds the app and goes through its screens in Chrome, with a dropped connection, an altered key file and a higher limit for small payments. The coverage report leaves out `src/ui` and `src/demo/demo.ts`, which only that test runs.
