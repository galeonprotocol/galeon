# Put the first test vault's app and relay online

These are the steps from "the vault is deployed" to "a person can use the app on a phone". Vercel serves the app
and its list of approvals as one static site, `app.galeonprotocol.org`. Railway runs the relay as one process.
Everything is for test money only.

Only a maintainer does this. Paste secrets straight into the hosts, never into a file of this repository, a
message or an issue. None of it has been tried on the real hosts yet, so correct this page as you go.

## Before you start

- The vault's public deployment record, with `status` as `finished` and `release` as 1, and its check passed. The
  package that checks it can be newer than the one that deployed it, but only the package that started a deployment
  can finish it.
- A computer with this repository and what the [app's README](../apps/app/README.md#run-it) asks for: Node 26,
  pnpm, Rust, `wasm-bindgen-cli` and the circuit files. Also `jq` and the [Vercel CLI](https://vercel.com/docs/cli).
- Access to Pimlico, Railway, Vercel and the domain in Cloudflare.
- The three [test keys](../apps/app/README.md#pay-a-person) of the organisation, in the terminal's environment.
  The seed has to be the one the vault was deployed with, and the publisher the vault's approvals publisher. Both
  accounts need a little Base Sepolia ETH, and the payer also needs some of the record's `addresses.token`, the
  test USDC.
- An Android phone with Chrome 146 or later.

Prepare the checkout with these. Run them again after changing to `main`:

```bash
pnpm install --frozen-lockfile
pnpm --filter @galeon/prover build:wasm
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/prover build
```

Use the same computer for steps 3 to 7. The folder that is published and the list of approvals live there.

## 1. Pimlico: who pays the gas

1. In the [dashboard](https://dashboard.pimlico.io), make a project with no card and no balance, and an API key
   that allows bundler and paymaster methods.
2. Make a sponsorship policy for Base Sepolia only, with a global limit and a limit per user operation. The relay
   spends up to 0.01 ETH a day, or 0.045 on a demo day. Look at whether the global limit starts again by itself:
   if it doesn't, it has to cover all the days until you change it. All calls come from one account, so a limit
   per user has to allow as much as the global one.

**You see** a key and a policy whose name starts with `sp_`.
**Undo:** turn the policy off. From then on the relay answers `sponsor_refused`, and nothing is paid for.

## 2. Railway: the relay

1. Make an empty project with one empty service. Connect it to this repository. Until this change is in `main`,
   choose its branch, `feat/test-network-launch`.
2. Copy the [settings](../apps/relay/README.md#on-railway) and
   [every variable](../apps/relay/README.md#every-variable-for-the-test-vault) from the relay's README. Seal the
   two secrets.
3. Under Networking, generate a domain, then deploy.

**You see** `relay: listening on port …` in the log. This asks the relay about a call that doesn't exist, which
makes it check the node, the vault and Pimlico:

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

On the branch of this change, write the vault and the relay into the app, then check them. The check only reads:

```bash
pnpm --filter @galeon/app vault:use <record.json> https://<relay-domain>
```

```bash
pnpm --filter @galeon/app organisation check
```

**You see** `ok: 0 events, 0 people registered`. Any other answer says what doesn't match. `no connection` can
also mean that there is no vault at that address.

Compare `vault` in `apps/app/src/chain/deployment.ts` with the record once more. Commit that file. In the same
commit, correct the lines that say that the relay hasn't run on Railway, in `apps/relay/README.md`,
`apps/relay/PROGRESS.md` and `docs/qa-plan.md`. Merge the pull request once it is approved. The merge also publishes the website, which says that the first version is on a
test network. Then change the branch in Railway to `main`.

**Undo:** `git restore apps/app/src/chain/deployment.ts` before the commit, or a revert after it.

## 4. The first list of approvals

A new vault has none. This changes nothing if there is already a list, because losing a real one makes everyone's
money wait:

```bash
test ! -e apps/app/approvals.json && echo '{"leaves":[]}' > apps/app/approvals.json
```

If the list is from another vault or a rehearsal, move it away first.

## 5. Vercel: the app

From `main`, with no local changes. `fonts` is optional and only for our own site:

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

**You see** `Ready in apps/app/hosting/app, 0 approved`, then an address from Vercel.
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

This is also the first payment and approval. Do it alone before inviting anyone: Pimlico takes the relay's very
first call by itself. The wallet lives in the open page, so don't close or reload it until the end.

| Where    | Do                                                                                                                                            | You see                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| Phone    | Open `https://app.galeonprotocol.org` in Chrome, on mobile data, and create a wallet                                                          | The home screen, with no money. The first time can take a minute                                 |
| Phone    | Connect it by USB, open `chrome://inspect` in Chrome on the computer, and in its console type `document.getElementById("app").dataset.engine` | `arkworks`. With `snarkjs`, the isolation header is missing or Chrome is too old                 |
| Computer | `pnpm --filter @galeon/app organisation last`                                                                                                 | The address on the phone. Stop if it is another one                                              |
| Computer | `pnpm --filter @galeon/app organisation pay <address> 5`                                                                                      | A transaction, and on the phone 5 USDC under review                                              |
| Computer | `pnpm --filter @galeon/app organisation approve <transaction>`                                                                                | `approved`                                                                                       |
| Computer | At once: `pnpm --filter @galeon/app host:approvals`, then the `vercel deploy` command of step 5                                               | `1 approved`, and on the phone money that can be withdrawn                                       |
| Phone    | Withdraw 2 to an address you control                                                                                                          | "Retiro listo" and 3 left. The address has 2 USDC in a block explorer                            |
| Phone    | Withdraw everything                                                                                                                           | A question, because that address already got money. Then nothing left, and 5 USDC in the address |
| Computer | `pnpm --filter @galeon/app organisation check`                                                                                                | `ok`, and `1 people registered`                                                                  |

**Undo:** a payment can't be undone, but the wallet can withdraw it. An approval can't be taken back with these
commands. Keep a copy of `approvals.json` after each approval. If it is lost, use that copy or download
`https://app.galeonprotocol.org/approvals.json`, and never start a new one.

**Publish the list right after every later `approve`, in the same way.** From the moment the vault has the new
approval until the new list is online, the app can't match the two, so everyone's approved money shows as under
review and nobody can start a private withdrawal. No money is lost. Don't approve while people are withdrawing.
Publishing replaces nothing else in the folder.

## 8. Before you invite people

- Do the [check of the client's address](../apps/relay/README.md#check-the-header-first) in Railway, and turn on
  the limit by client if it passes. **Undo:** remove both variables.
- Look at what the request logs of Vercel and Railway keep. Both see internet addresses.
- The usual limits allow 6 new wallets and 6 private withdrawals a day. For a day with more people, use the
  [demo day](../apps/relay/README.md#a-demo-day) limits, and turn them on and off within one UTC day.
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
