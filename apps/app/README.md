# @galeon/app

The recipient app: a person creates a wallet, receives a payment and withdraws all or part of it. It is in Spanish and made for low-end Android devices.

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

### On a phone over USB

Turn on USB debugging on the phone and connect it. With `preview` running, forward the port:

```bash
adb reverse tcp:4173 tcp:4173
```

Then open `http://localhost:4173` in Chrome on the phone. Use `localhost` and not the computer's network address, because browsers only isolate secure pages.

### Isolation

arkworks needs threads, and browsers give threads only to isolated pages. `vite.config.ts` sends `Document-Isolation-Policy: isolate-and-credentialless` with every file. Any other server has to send it too. Android needs Chrome 146 or later. Without isolation the app still works, with snarkjs.

`document.getElementById('app').dataset.engine` says which engine is in use.

## Structure

| Folder       | What it holds                                                                            |
| ------------ | ---------------------------------------------------------------------------------------- |
| `src/ui`     | Screens, all the text in `texts.ts` and all the styling in `styles.css`                  |
| `src/app`    | `App`: the state the screens draw and the methods they call. No text and no markup       |
| `src/wallet` | The open wallet, the choice of notes and a withdrawal from start to finish               |
| `src/vault`  | What the app needs from a vault, the simulated one and the proof check                   |
| `src/demo`   | The simulated organisation, its approval service and the phone's connection to the vault |

A new design replaces `src/ui`. A contract replaces `simulated-vault.ts` behind the `Vault` interface.

Vite builds the app into static files, because it has no server and no pages to render ahead. Preact draws the screens. It is one small dependency, which matters on a slow phone.

## How a withdrawal behaves

- Withdrawing everything is the default. The circuit spends one payment at a time, so several payments take several proofs, sent one after the other to the same address.
- An amount uses the smallest payment that covers it.
- Before each send, the app looks in the vault for an earlier one. If the answer is lost, it looks again and sends the same proof, so nothing is paid twice.
- If it can't look, the only button is "Revisar ahora", because a new withdrawal could pay a second time.
- If the vault changed while the proof was being made, the app proves again once, with the same note. After a second time it stops and asks.
- A circuit file with the wrong hash is refused, and the money stays in the balance. The hashes are fixed when the app is built.

## Tests

```bash
pnpm --filter @galeon/app test:coverage
pnpm --filter @galeon/app test:browser
```

Every proof in both is real. `test:browser` builds the app and goes through its screens in Chrome, with a dropped connection and with an altered key file. The coverage report leaves out `src/ui` and `src/demo/demo.ts`, which only that test runs.
