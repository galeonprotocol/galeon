# Put the first test vault's app and relay online

These are the steps from "the vault is deployed" to "a person can use the app on a phone". Vercel serves the app
and its list of approvals as one static site, `app.galeonprotocol.org`. Railway runs the relay as one process.
Everything is for test money only.

Only a maintainer does this. Paste secrets straight into the hosts, never into a file of this repository, a
message or an issue. Steps 1 to 7 were done on 2 January 2027, except the run on mobile data. Correct this page if something has changed.

## Before you start

- The vault's public [deployment record](deployments/base-sepolia-v1.json), with `status` as `finished` and `release` as 1, and its check passed. The
  package that checks it can be newer than the one that deployed it, but only the package that started a deployment
  can finish it.
- A computer with this repository and what the [app's README](../apps/app/README.md#run-it) asks for: Node 26,
  pnpm, Rust, `wasm-bindgen-cli` and the circuit files. Also `jq` and the [Vercel CLI](https://vercel.com/docs/cli).
- Access to Pimlico, Railway, Vercel and the domain in Cloudflare.
- The payer's and the publisher's [test accounts](../apps/app/README.md#pay-a-person) and the approval seed. The seed
  is the one the vault was deployed with, and the publisher is the vault's approvals publisher. Both accounts need
  a little Base Sepolia ETH, and the payer also needs some of the record's `addresses.token`, the test USDC.
- An Android phone with Chrome 146 or later.

Use one computer and one checkout for everything: the published folder and the list of approvals live there. Build
what the app needs:

```bash
pnpm install --frozen-lockfile
pnpm --filter @galeon/prover build:wasm
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/prover build
```

Step 7 needs the three keys in the terminal. Put them there without leaving them in its history: run this once for
each of `GALEON_PAYER_KEY`, `GALEON_PUBLISHER_KEY` and `GALEON_APPROVAL_SEED`, paste the value and press Enter.
Nothing shows. Closing the terminal forgets them.

```bash
read -rs GALEON_PAYER_KEY && export GALEON_PAYER_KEY
```

## 1. Pimlico: who pays the gas

1. In the [dashboard](https://dashboard.pimlico.io), make a project with no card and no balance, and an API key
   that allows bundler and paymaster methods.
2. Make a sponsorship policy for Base Sepolia only. Its [limits](https://docs.pimlico.io/references/platform/api/sponsorship-policies/object)
   are in dollars, and they never start again unless you choose it. So set a **daily** global limit of 20 dollars,
   and 7 dollars for each operation. Leave the limit per user empty, because every call comes from the relay's one
   account. The relay stops by itself at 0.01 ETH a day, 16 dollars at the price of 31 December 2026 (1,637 dollars).
   If the price is very different, change both in proportion.

**You see** a key and a policy whose name starts with `sp_`.
**Undo:** turn the policy off. From then on the relay answers `sponsor_refused`, and nothing is paid for.

## 2. Railway: the relay

1. Make an empty project with one empty service. Either connect it to this repository, on the branch
   `main`, or upload a clean clone of the reviewed commit with `railway up`, which needs no access
   to GitHub. Copy the [settings](../apps/relay/README.md#on-railway) from the relay's README.
2. **Try the build first**, with no variables but `RAILPACK_NODE_VERSION`, because Railway picks the versions. The build
   log should name Node 26 and pnpm 12.30.1, and the relay should then stop with
   `relay: RELAY_REQUESTS_PER_MINUTE is missing`. If the build fails or has another version, the README has
   [another way](../apps/relay/README.md#if-the-build-has-the-wrong-versions).
3. Add [every variable](../apps/relay/README.md#every-variable-for-the-test-vault). Seal two of them,
   `RELAY_PRIVATE_KEY` and `PIMLICO_API_KEY`. `PIMLICO_POLICY_ID` needs no seal, but don't publish it either.
4. Under Networking, generate a domain, then deploy.

**You see** `relay: listening on port …` in the log. That only means that no variable is missing or malformed. **After
this and every later deployment**, ask the relay about a call that doesn't exist, which makes it try the node, the
vault and Pimlico:

```bash
curl -H 'origin: https://app.galeonprotocol.org' -H 'content-type: application/json' \
  -d "{\"id\":\"0x$(printf '%064d' 0)\"}" https://<relay-domain>/status
```

The answer has to be `{"error":"not_found"}`. With `unavailable`, the log says whether the `chain` or the
`bundler` failed. If the log names a variable, that one is missing or wrong. This doesn't try the policy: a wrong
`PIMLICO_POLICY_ID` shows only with the first wallet, as `sponsor_refused`.

**Undo:** remove the deployment. The app then can't create wallets or withdraw in private, but the money stays in
the vault.

## 3. The app's settings

Write the vault and the relay into the app, then check them. The check only reads:

```bash
pnpm --filter @galeon/app vault:use <record.json> https://<relay-domain>
```

```bash
pnpm --filter @galeon/app organisation check
```

**You see** `ok: 0 events, 0 people registered`. Any other answer says what doesn't match. `no connection` can
also mean that there is no vault at that address.

Compare `vault` in `apps/app/src/chain/deployment.ts` with the record once more. Commit and push that file, and
have the pull request reviewed. Go on with the reviewed commit, and **don't merge yet**: the merge publishes the
website, which says that the first version is on a test network, so it waits for step 7.

**Undo:** `git restore apps/app/src/chain/deployment.ts` before the commit, or a revert after it.

## 4. The first list of approvals

A new vault has none. This changes nothing if there is already a list, because losing a real one makes everyone's
money wait:

```bash
test ! -e apps/app/approvals.json && echo '{"leaves":[]}' > apps/app/approvals.json
```

If the list is from another vault or a rehearsal, move it away first.

## 5. Vercel: the app

From the reviewed commit, with no local changes. `fonts` is optional and only for our own site:

```bash
pnpm --filter @galeon/app fonts
```

```bash
pnpm --filter @galeon/app host:app
```

```bash
vercel deploy --prod --cwd apps/app/hosting/app
```

The first time, Vercel asks for a project. Make a new one, apart from the website's, and don't connect it to Git:
a push must never replace the app.

**You see** `Ready in apps/app/hosting/app, 0 approved`, then an address from Vercel. `host:app` and `host:approvals`
refuse a list that isn't the vault's, and say what to do.
**Undo:** `vercel rollback --cwd apps/app/hosting/app` goes back to the deployment before. That brings back its
list of approvals too, and new deployments stay off the domain until you
[undo the rollback](https://vercel.com/docs/instant-rollback). Once there are approvals, it is better to check out
the last good commit and run the last two commands again, because they keep the list.

## 6. Cloudflare: the address

1. In the Vercel project, under Domains, add `app.galeonprotocol.org`. Vercel shows a CNAME record.
2. In Cloudflare, add that record with the name `app` and the proxy **off** (DNS only), so that only Vercel
   answers.

**You see** the domain as valid in Vercel, and both headers here:

```bash
curl -sI https://app.galeonprotocol.org | grep -i document-isolation-policy
curl -sI https://app.galeonprotocol.org/approvals.json | grep -i cache-control
```

The first has to be `isolate-and-credentialless` and the second `no-store`.
**Undo:** delete the record in Cloudflare.

## 7. A full run on an Android phone

This is also the first payment and approval. Do it alone: Pimlico takes the relay's very first call by itself. The
wallet lives in the open page, so don't close or reload it until the end.

First turn on USB debugging: in the phone's settings, under "About phone", tap the build number seven times, then
turn on "USB debugging" in the developer options. Connect the phone and accept the computer on its screen.

| Where    | Do                                                                                                                                               | You see                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| Phone    | Open `https://app.galeonprotocol.org` in Chrome, on mobile data, and create a wallet                                                             | The home screen, with no money. The first time can take a minute                                                                  |
| Computer | Open `chrome://inspect` in Chrome, press "inspect" under the app's page, and in its console type `document.getElementById("app").dataset.engine` | `arkworks`. With `snarkjs`, the isolation header is missing or Chrome is too old                                                  |
| Computer | `pnpm --filter @galeon/app organisation last`                                                                                                    | The address on the phone. Stop if it is another one                                                                               |
| Computer | `pnpm --filter @galeon/app organisation pay <address> 5`                                                                                         | A transaction, and on the phone 5 USDC under review                                                                               |
| Computer | `pnpm --filter @galeon/app organisation approve <transaction>`                                                                                   | `approved`                                                                                                                        |
| Computer | At once: `pnpm --filter @galeon/app host:approvals`, then the `vercel deploy` command of step 5                                                  | `1 approved`, and on the phone money that can be sent                                                                             |
| Phone    | Send 2 to an address you control                                                                                                                 | "Envío listo" and 3 left. The address has 2 USDC in a block explorer                                                              |
| Phone    | Send everything to the same address                                                                                                              | A question about the amount and one about the address, because it already got money. Then nothing left, and 5 USDC in the address |
| Computer | `pnpm --filter @galeon/app organisation check`                                                                                                   | `ok`, and `1 people registered`                                                                                                   |

**Undo:** a payment can't be undone, but the wallet can withdraw it. An approval can't be taken back with these
commands. Keep a copy of `approvals.json` after each approval. If it is lost, use that copy or download
`https://app.galeonprotocol.org/approvals.json`, and never start a new one.

**Publish the list right after every later `approve`, in the same way.** From the moment the vault has the new
approval until the new list is online, the app can't match the two, so everyone's approved money shows as under
review and nobody can start a private withdrawal. No money is lost. Don't approve while people are withdrawing.
Publishing replaces nothing else in the folder.

## 8. Merge

For another vault, correct the lines that name the one before, in `README.md`, the `PROGRESS.md` files of the app and
the relay, and the [QA plan](qa-plan.md). Add its record to `docs/deployments`, have that commit reviewed, then merge.

The merge publishes the website. The app and the relay need no new deployment, and reverting the merge doesn't change
them.

## 9. Before you invite people

- **People outside the team, on their own:** not yet. The relay needs records that survive a restart, so it needs a
  [database](../apps/relay/README.md#settings-to-create) first. A demo with someone of the team there can go
  without: nobody deploys meanwhile, and if the relay does restart, a payment still can't be paid for twice, because
  the chain remembers it. What is lost is the count of the day and the answer to calls in progress.
- Look at what the request logs of Vercel and Railway keep. Both see internet addresses.
- On ordinary days, do the [check of the client's address](../apps/relay/README.md#check-the-header-first) and turn
  on the limit by client if it passes. **Undo:** remove both variables.
- The usual limits allow 6 new wallets and 6 private withdrawals a day. For a demo, follow
  [A demo day](../apps/relay/README.md#a-demo-day): it raises the limits, also Pimlico's, and turns the limit by
  client off, because phones on one Wi-Fi share it.
- Tell people that it is test money, and that closing the page ends their wallet.
- Any deployment of the relay forgets the day's counts. Don't deploy while someone is withdrawing.

## If something fails

| What you see                                                  | Look at                                                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| The app says that it doesn't know what happened to every call | `RELAY_ORIGINS`. It has to be the app's exact address, with no slash at the end         |
| "Llegó a su límite de hoy"                                    | The day's calls are used up. They come back at 00:00 UTC                                |
| The relay answers `sponsor_refused`                           | Pimlico: the policy, its limits and the credits left                                    |
| The relay answers `too_much_gas`                              | `RELAY_MAX_GAS`                                                                         |
| Everyone's money is under review after `approve`              | The list online. It has to be the same as `apps/app/approvals.json`. If not, publish it |
| `unknown release`                                             | The vault was upgraded. The app needs an update before new wallets and payments         |
