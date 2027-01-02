# @galeon/app

The recipient app: a person creates a wallet, receives a payment and sends all or part of it to another address. The screens say "send". The code and this document also call it a withdrawal, because the money leaves the vault. It is made for low-end Android devices and speaks Spanish and English.

> **For a test network only.** Every screen says so. The proofs are real, but anyone who built the proving keys could forge one. Nothing here has had a security review. Do not use it with real funds.

Nothing about the person is stored. The browser keeps only the public circuit files and a copy of the vault's public logs, so the next visit doesn't download them again. [architecture.md](../../docs/architecture.md#what-the-device-keeps) has the rules for that copy. The keys live in memory, so closing or reloading the page closes the wallet, and the browser asks before that happens. Its 12 words open it again, on any device.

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

`src/chain/deployment.ts` is the only file that says which vault the app uses. This fills it in, from the public record of the vault's deployment and the relay's address, and sends nothing:

```bash
pnpm --filter @galeon/app vault:use <record.json> https://<relay-domain>
```

It takes only a `finished` record of release 1 on `base-sepolia`, with these values:

- `vault` is `addresses.vault`, the proxy, and never `addresses.vaultCode`. The record needs both, and they and the token have to differ. `keystore` is the same address, because the vault keeps the owner records.
- `startBlock` is `deploymentBlock`, and `token`, `version` and `configId` are the record's.
- `rpcUrl` is a public node that needs no key and answers browsers on any site. `logRange` is 50,000 blocks, the most it gives at once as of 2 January 2027. With a node that gives fewer, the app halves what it asks for until it gets an answer, and tries more again later. Base's own node gives 200.
- `approvalsUrl` is `/approvals.json`, on the app's own site, and `readTag` is `latest`.
- `binding` is `galeonVault` of `src/chain/galeon-vault.ts`, which encodes the calls and reads the events, answers and errors with the ABI in [`packages/vault-abi`](../../packages/vault-abi/README.md).

Run it again to change the vault or the relay. To undo it, restore the file with Git.

The build stops if a field is missing or malformed. It takes only the chains named in `src/chain/network.ts`, Base Sepolia and one on your own computer, because every screen says that the money isn't real. It refuses a zero address and a `binding` that lacks a part. The address of a service has to be `https`, on `localhost`, or a path on the app's own site. The build doesn't ask the node which chain it is on. The command below does.

This reads the vault as the app does and sends nothing:

```bash
pnpm --filter @galeon/app organisation check
```

It checks the chain, the vault's summary, its events and an owner record, and compares the token, the keystore, the version, `configId` and the start block with what the vault says. It can't check the approvals and sender addresses, or whether the vault takes the app's calls. The first payment and withdrawal do that. `pay` also stops if the approval seed isn't the one the vault uses now.

The code behind a vault can be replaced. The vault says which release runs, and `src/chain/galeon-vault.ts` lists the ones this app was made for. With any other, nobody can create a wallet, and `check` and `pay` stop with `unknown release`. Reading and withdrawing go on. The release is asked just before a payment or a registration goes out, so an upgrade that lands in between isn't noticed.

`readTag` is how settled a block must be before the app believes it: `latest`, `safe` or `finalized`. `latest` can still change, so it is for test networks only. The node also has to answer for `finalized`, and take `eth_call` at a block hash.

This measures how long the app takes to read the vault from the real node, for a vault of 5 and of 30 days, with and without a copy on the device. It only reads. An older vault is the same one read from earlier, empty blocks:

```bash
pnpm --filter @galeon/app read-times
```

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

The vault is deployed with the public half of that seed. `organisation key` prints it, before there is a vault.

```bash
pnpm --filter @galeon/app organisation last
pnpm --filter @galeon/app organisation pay galeontest1… 75
pnpm --filter @galeon/app organisation approve 0x…
```

`last` prints the code of whoever registered most recently. Anyone can register, so compare all of it with the code on the person's screen before paying it. `pay` takes the code and refuses one with a mistake or for another network. For now it also takes an address, which has no check if it is written all in one case. `pay` prints the transaction that `approve` needs. If a payment may have gone through without an answer, the script says so and names the transaction. Look it up before paying again.

`approve` writes the list of approvals to `apps/app/approvals.json`, and `preview` serves it. It stops if that list doesn't start with the approvals the vault already has, because publishing it would undo them. Only one `approve` runs at a time.

`pay` seals the payment to the viewing key in the vault's record, once it matches the person's last registration. With `readTag` set to `finalized`, `pay` and `approve` say that they don't know, because the reads take longer to reach the new block than they wait.

A person's wallet can't pay network fees, so the app hands each call to the relay of `apps/relay`, whose address is `senderUrl`. The relay answers only at `/` and `/status`. If its address has a path, such as `/relay`, the host has to remove the path before it passes the request on. The app's origin must be one of the relay's `RELAY_ORIGINS`. A browser hides the answer to any other origin, and the app then says that it doesn't know what happened.

### Put it online

The [launch guide](../../docs/launch-test-network.md) has every step, with the relay and the domain. This is the app's part.

One folder goes to [Vercel](https://vercel.com/docs/cli/deploy) as it is, with the app and the list of approvals. The app is built here, because the host has no Rust and no circuit files.

```bash
pnpm --filter @galeon/app host:app
```

It writes `apps/app/hosting/app`, with the headers in `vercel.json`, and sends nothing. It asks the vault how many approvals it has and their root, and refuses any other list, because with one everyone's money would wait. It needs `apps/app/approvals.json`. For a new vault, write `{"leaves":[]}` there. A maintainer publishes the folder with this, which asks for the project the first time:

```bash
vercel deploy --prod --cwd apps/app/hosting/app
```

After every `approve`, put the new list in the folder and publish it again. This replaces only the list, after the same check, so the app online stays the one that was tested. Do it at once: until the new list is online, the app can't match it with the vault, and **everyone's** approved money shows as waiting, not only the new payment.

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

## The 12 words

- A new wallet starts with its words, made on the device from the Spanish or the English list, by the app's language at that moment. The person copies them and writes three of them again, at random places. Only then does the app register the wallet and show the code to get paid, so nobody can be paid into a wallet whose words weren't checked.
- If the registration fails or its answer is lost, trying again uses the same words, because the vault may have the wallet already. Going back to the first screen drops them, and the next wallet gets others.
- Coming back takes the words in either language, with capitals, missing accents, numbers or extra spaces. `readPhrase` of `packages/wallet-core` says which words aren't on the list, how many there are, or that they don't belong together.
- To find the wallet, the app reads the whole history of the vault, as it does for a balance, and compares it with the addresses the words give. It never asks the node about one owner, so that question can't say whose wallet it is. Later calls do name the person: registering a wallet, and looking for ETH for a public return.
- Home shows once everything was read. If a read fails, the screen says that it couldn't look, and never that there is no wallet. Without a wallet, it says so and makes none.
- Words with several wallets in the vault open none of them, because the app would show only part of the money. This app registers one wallet for each phrase.
- Words stay in the memory of the open page. They are never stored, logged, sent or put in an error, and the fields turn off autocomplete, autocorrect, spell check, capitals and translation. A person's keyboard can still remember what they type.
- "Salir" closes the wallet, for a shared device. It reloads the page, which clears the memory.

## How a withdrawal behaves

- "Todo" is the default. The circuit spends one payment at a time, so several payments take several proofs, sent one after the other to the same address.
- Before saying "done" to a withdrawal of several payments, or stopping, the app looks in the vault for each one again, because the chain can drop a recent block. One that is gone is sent again, with the same note. If that look fails, or its answer is no later than the last one and lacks a payment, the app doesn't say "done". It says that it couldn't check, also next to what it had already sent when it stops for another reason.
- An amount uses the smallest payment that covers it. If a withdrawal takes several transfers, the review says how many, and that anyone can see where they go.
- Received payments under 1 USDC, and what is left of them, are not used for "Todo" or for an amount, because each payment takes its own proof and transfer. The form shows them apart, and the person can add them. If an amount needs them, the app says so. `src/wallet/settings.ts` sets the limit.
- Before each send, the app looks in the vault for an earlier one. If the answer is lost, it looks again and sends the same proof, so nothing is paid twice.
- A withdrawal whose answer was lost stays open until the vault shows it, or shows a finalized block past its deadline of 30 minutes. On Base that comes some 15 to 20 minutes after the deadline. The device's clock has to be past it too. Until then the only button is "Revisar ahora", and the screen says that it can take about an hour, and to wait that long before another withdrawal if the person closes the page and comes back. The open page is the only one that knows about that withdrawal. If the relay answers `daily_limit`, the screen says that the service reached its limit for the day. It can send again, but only the same payment, which the vault takes once, and with the same deadline.
- While the relay says `pending`, the app keeps asking. After `expired`, or no answer or a passing error to the call itself, it hands over the same call again, which the relay pays once. After 100 seconds, or three requests in a row without an answer, it stops. Then it looks in the vault, for a withdrawal and for a new wallet's registration.
- When the relay says `reverted` or `would_revert`, the app reads the vault, and makes a new proof of the same note if the old one is stale. It doesn't go by the receipt alone, because the relay's transaction succeeds even when the call inside it fails.
- The app says that nothing was sent only when the relay answers `bad_request`, `too_large`, `call_not_allowed` or `origin_not_allowed` to the first request, when it stopped before handing the call over, or when what it reads from the vault shows it. A transaction that failed doesn't count, because the call could still land in another one.
- The change names the destination, so a withdrawal to one address is never taken for one to another.
- "Todo" sends the amount on the form. If the balance changes meanwhile, the app shows the new amount and asks again.
- After a withdrawal, and whenever the person goes home, the old balance is hidden until it is read again. A node that is behind doesn't bring back money the app already saw leave. One up to ten minutes behind doesn't hide a payment it already showed.
- One read runs at a time, with at most four requests for logs at once, and it stops asking the node when its time is over. When the node is busy it pauses, up to 8 seconds, and gives up after five tries. The next one carries on from there. Whoever asks meanwhile shares the next one.
- Every wait ends: two minutes for a read and a little over four for a call that was sent. `src/vault/limits.ts` sets both.
- A payment sealed to this person that the wallet can't use is mentioned and stays out of the balance. An envelope that opens for nobody is not mentioned, because it could be for anyone.
- If the vault changed while the proof was being made, the app proves again once, with the same note. After a second time it stops. The relay had the call both times, so the withdrawal stays open like one whose answer was lost.
- A withdrawal goes to the relay and to nobody else first. Whoever holds the call can send it, so the app doesn't try it at the node. Other calls are tried there, so a refusal costs nothing. Once sent, a withdrawal without a receipt counts as unknown, because it can still land.
- What the app reads must match the vault's summary at the same block, by its hash: notes, envelopes, spent notes and registered owners. The summary comes from the same endpoint, so this finds gaps and mistakes. It doesn't replace an endpoint you trust.
- A withdrawal is done only when the vault shows it, whatever the sender answered. With `latest`, the chain can still drop its block, and then the money is back in the balance. With `readTag` set to `safe` or `finalized` that takes many minutes, and until then the app says it doesn't know.
- The circuit files, about 29 MB, start to download once the wallet is created, and the screen doesn't wait for them. If that fails before a withdrawal needs them, the withdrawal downloads them. A withdrawal already waiting for them stops, and trying again downloads them. A slow download carries on while data keeps coming. After 30 seconds without any, it is tried once more, and then the withdrawal stops with the money in place. The files stay in the browser's storage for the next visit, and are checked each time they are read. If the browser has no room or blocks storage, they are gone when the page closes. The [prover's README](../../packages/prover/README.md#files-on-the-device) has the details.
- A circuit file with the wrong hash is refused, and the money stays in the balance. The hashes are fixed when the app is built.

## What others will see

Before the button, a card says what a send shows. The address, the amount and the time are public. Which payment it came from isn't shown, unless the count below is zero: then the card says that it can be worked out. Each line says so in words.

Under them comes a count: "At most N other payments could be the one behind this." `src/wallet/privacy.ts` works it out on the device, from the public history the app already downloaded to read the balance. Nothing is asked about the person, the amount or the address. N is the number of payments of at least that amount, or the number of approved payments if that is smaller, minus the payment itself. With several transfers it goes by the biggest one, which has the fewest.

- It is a ceiling. The real number can't be higher and is usually lower, because time, amounts that match and repeated addresses rule out more, and the app can't say by how much.
- It counts payments and not people. Several can be for one person, also for this one, and some may have left already.
- It isn't a score, and a high number doesn't mean that a send is private. On a test network the payments are tests, so the card always adds that this won't hide anyone yet.
- If the history lacks the payment itself, the card leaves the count out.

The form warns before three things that make a send easier to trace, and offers a safer choice as the main button. Each warning shows once for the same amount or address:

- The amount, or one of its transfers, is the same as a payment received.
- Everything is being sent, and the wallet received only one payment.
- This wallet already sent money to that address. The history that the app keeps leaves it out, but the change of each send depends on it, so the wallet can check its own history.

With the first two it suggests a round amount, only if more payments could be behind the transfers it would take.

It refuses the wallet's own address, which would tie the send to the person, and the vault's, which takes no transfers. It also refuses any registered Galeon account, because the app can't move ordinary transfers out of those. It knows the registrations up to its last read, and looks again when the person presses send.

There is no sample address. Nobody would hold its key, so whatever was sent there would be lost. Instead, the form has a short answer on where to copy an address.

## Getting paid and the activity

- The person shares a code, not an address. Ordinary wallets refuse it, because money sent to the address itself stays outside the vault. [wallet-core](../../packages/wallet-core/README.md#code-to-get-paid) has the format.
- The code contains the owner's address, so whoever has it can see on the chain when that address registered, its public returns and what was sent straight to it. Payments into the vault and private sends don't name it.
- [qr](https://github.com/paulmillr/qr) draws the code on the device. It has no dependencies, and its licence is MIT or Apache 2.0.
- The activity comes from the vault's history, so nothing is stored. What came in less what went out is always the balance. A send from several payments is several entries, because the chain has them as separate transfers and nothing says they belong together.
- A receipt shared as text has the transaction's hash and no link, because messaging apps open links to preview them.

Three questions aren't answered by the vault's events or its summary:

| Question                                          | How it is asked                                                                                                                                                                   |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Money at the person's own address                 | The balances of everyone registered, through [Multicall3](https://www.multicall3.com), every five minutes, and after any public return in the vault. Every open app asks the same |
| The time of a public return                       | The blocks of the newest 50 public returns in the vault, whoever made them, as soon as the app reads them and on any screen. Each has to have the hash that its event names       |
| Whether the address has ETH, and its registration | By the person's own address, as before: when they create the wallet and when they take a payment back in the open                                                                 |

`src/wallet/public-reads.ts` has the first two. With more than 2,000 people registered, the first isn't asked, because asking about some of them would say more about who asks.

## Taking a payment back in the open

A public return pays a whole payment to the person's own registered address and needs no approval. Everyone can see that the payment was theirs, so the private withdrawal stays the main way out. The app offers the return for money that isn't approved, and after a private withdrawal that stopped with nothing on its way. The same card says before the button that nothing is hidden. For what is left of an earlier withdrawal, it also says that the return shows whose that withdrawal was.

- The person's own account sends it and pays the gas. The vault takes the call from nobody else, so it is tried at the node first. Without enough ETH, nothing is sent. The screen says beforehand that ETH is needed, unless it knows that the address has some.
- It is the same machine as a withdrawal, in `src/wallet/withdrawal.ts`: one call at a time, and the vault has the last word on a lost answer. Repeating a return can't do harm, because the vault takes it once and pays only this person. So the person can leave while an answer is missing, and until the vault shows it, no private withdrawal uses that payment. If the return lands later, home says that the money arrived, because the app can't move it from there. The payment is free again if the transaction fails in a block, because then none before it can land either.
- A lost return never expires, unlike a withdrawal, because nothing we can read says that the vault looks at the deadline when the owner sends the call. A new try has the same number as the first transaction, so only one can land and pay gas. While the first is stuck, a node may refuse the second for having the same price.
- It costs 0.005 ETH at most, because the price comes from the node. Before it sends, the app checks that the address has enough ETH for the gas and for what Base charges on top of it, for writing to Ethereum and for its operator.
- Its circuit files, about 11 MB, are downloaded only when someone makes one, and then stay on the device too.
- The app can't move money out of that address yet, and the screen says so. The wallet's 12 words also give the key of that address.

## Tests

```bash
pnpm --filter @galeon/prover build:native
pnpm --filter @galeon/app test:coverage
pnpm --filter @galeon/app test:browser
```

Every proof in both is real. The first command builds the prover as a program that makes them on one core. Without it, snarkjs makes them, with several times the work. In CI the tests stop without it. snarkjs verifies them either way. The contract itself doesn't run here, so `test/double` has a vault that checks proofs and signatures for real, behind JSON-RPC. It speaks the contract's ABI through viem, the relay's library, and shares no encoding with the app. What it accepts and refuses is written by hand, so it doesn't show what the contract does. The network double in `test/unruly-vault.ts` drops, delays and reorders answers from a seed, and checks that what left the vault is what the person was told. `PAID_ONCE=101-200` before the first command tries other seeds. `test:browser` builds the app and goes through its screens in Chrome, against that vault over HTTP, with a dropped connection, an altered key file and a higher limit for small payments. The coverage report leaves out `src/ui`, which only that test runs.

`test/relay` runs the app's sender against the relay's own server, bundler and paymaster on a local chain. Install that chain once, or those tests fail:

```bash
pnpm --dir apps/relay/test/local-chain install --frozen-lockfile --ignore-scripts
```

The published build checks what ends up in it: the code, the files the code refers to and the ones in `public`. It stops if one comes from `test` or `scripts`, if a name in `src` says it stands in for something, or if `public` holds anything but the prover, the withdrawal's circuit and the title font. `test/published-build.test.ts` tries each.
