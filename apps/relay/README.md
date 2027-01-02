# Relay

Sends people's registrations and withdrawals to the first test vault on Base Sepolia, while a
paymaster pays the gas. People never need ETH.

It is for test networks only and has had no security review. The vault's functions come from
configuration, and the tests use a neutral published contract. The [launch guide](../../docs/launch-test-network.md)
puts it online with the app.

Anyone may send a withdrawal to the vault, because its proof fixes the amount and the destination.
The relay therefore can't change either. It can refuse a call, and then someone else can send it.

## Calls

Both endpoints take JSON by `POST` from one of the configured origins.

| Path      | Body                             | Answer                               |
| --------- | -------------------------------- | ------------------------------------ |
| `/`       | `{ "to": "0x…", "data": "0x…" }` | `{ "status", "id", "transaction" }`  |
| `/status` | `{ "id": "0x…" }`                | The same, for a call this relay sent |

`to` is the vault and `data` the encoded call. `id` is the hash to look up, and `transaction` is
there once the call is in a block. The hash goes in the body because hosts keep URLs in their logs.

| `status`   | Meaning                                                                                                                                |
| ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `done`     | It is in a block and worked.                                                                                                           |
| `reverted` | It is in a block and failed. Read the vault first: someone may have sent the same withdrawal. If not, the same call can be sent again. |
| `pending`  | It was sent, or may have been. Look it up again. The first answer has HTTP 202.                                                        |
| `expired`  | It never reached a block, because the bundler refused it or 15 minutes passed. The same call can be sent again.                        |

Anything else is `{ "error": "<code>" }`:

| Code                                                          | HTTP               | What the app can do                                                                                                                                                          |
| ------------------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bad_request`, `not_found`, `method_not_allowed`, `too_large` | 400, 404, 405, 413 | Fix the request. For `/status`, the relay doesn't know the hash.                                                                                                             |
| `origin_not_allowed`, `call_not_allowed`                      | 403                | Check the configuration: origin, vault and function.                                                                                                                         |
| `would_revert`                                                | 422                | Read the vault. If the note is unspent, make a new proof for the same note. If the registration isn't there, make a new one.                                                 |
| `too_much_gas`                                                | 422                | Nothing here, because the limit is too low. The call can still go to the vault another way.                                                                                  |
| `already_sent`                                                | 409                | Read the vault. This was paid for with another call, or the relay lost its record of one. If the note is still unspent or the registration isn't there, send it another way. |
| `in_progress`                                                 | 409                | Wait. Another call for the same thing is on its way.                                                                                                                         |
| `too_many_reverts`                                            | 409                | Read the vault. Three calls for the same thing reverted, so the relay won't pay for another. If it is still needed, send it another way.                                     |
| `busy`, `daily_limit`                                         | 429                | Try again in a minute, or the next day (UTC). `busy` can be about one client or about everyone.                                                                              |
| `sponsor_refused`, `unavailable`, `internal`                  | 502, 503, 500      | Try again. It is safe to repeat the same call.                                                                                                                               |

### Codes that mean nothing was sent

A new payment is one that spends a different note. A new proof for the same note isn't one, and it is always
safe, because the vault and the relay accept each note once. The app may start a new payment only after one
of these answers from `/`:

- `bad_request`
- `too_large`
- `call_not_allowed`
- `origin_not_allowed`

The relay gives them before it simulates or sends anything, so the request that got one sent nothing. They say nothing about an earlier request for the same call whose answer was lost. In that
case, read the vault.

For the other codes, follow the table above. After no answer at all, or an error without a code from the
host, repeat the same call. It is never paid for again if it went through.
Some codes look final and still aren't on the list:

- `would_revert` can mean that this payment already happened, sent by the relay before it lost its store or
  by someone else.
- `busy` is given before the relay looks for an earlier copy, which may be on its way.
- `sponsor_refused`, `daily_limit` and `too_much_gas` can follow a copy that a restarted relay forgot.

## How a call is paid for once

Each listed function names the arguments that a valid call can use only once, by kind, such as
`{ "nullifier": ["inputs.0"] }`. The relay hashes the vault, the kinds and the values into the nonce key of
the user operation, and the EntryPoint accepts one operation for each key and number. So copies, different
proofs that spend the same note, and different functions that spend it share one place in the chain. This
holds even if the store is lost or two instances race, as long as the calls spend exactly the same values.
Calls that share only some of them are kept apart by the store alone. The store also gives a repeated call
its first transaction.

A call can pass the simulation and still revert, when the chain changes in between. That gas is spent. The
relay pays for another one, the same or new, only once the EntryPoint's own event shows that the first
failed, because a call that reverts undoes everything it did. The bundler's word isn't enough: until the
chain confirms it, the answer is `in_progress`. After three reverts it stops. Anyone can send a call that
reverted again, because it is public, so a stranger can use up those attempts. The call can still go to the
vault another way.

When choosing the arguments:

- There are two kinds, `nullifier` and `key`.
- Use the same kind in every function that spends the same thing, such as `nullifier` in all that spend a
  note, and give those functions the same list where you can.
- Use another kind for anything a person can choose, such as a registration key. Otherwise someone could
  register with the nullifier of another person's pending withdrawal and block it.
- Name every one that a call spends. If one is missing, calls that share it can all be
  sponsored, and all but one revert.
- Never name one that can hold the same filler in every call. The first call would block all the others.
- Values are compared as whole numbers. The vault must refuse a nullifier written in a second way, such as
  the same one plus the field's modulus.

An operation counts as expired after 15 minutes, because Pimlico's sponsorship
[lasts 10](https://docs.pimlico.io/guides/how-to/paymasters/extending-sponsorship-duration). Don't extend it.

## What stops someone from draining the sponsor

An `Origin` header is easy to forge outside a browser, so it only keeps other sites out. The limits do
the rest:

- Only listed functions of the vault, in canonical encoding, with no value and a size limit.
- Every call is simulated from the relay's account before a sponsorship is requested.
- `RELAY_MAX_GAS` caps the gas of the whole user operation.
- Calls per minute and cost per day for each function, and a total per day. The most a call can cost is
  held before it is sponsored. What it didn't use is given back once the relay sees how it ended.
- The paymaster's own policy, which holds even if the relay miscounts. Whoever has the Pimlico key can
  leave the policy out, so keep that key in the host's secrets.

A registration needs no money, so anyone can make many. Keep its share of the day small. The shares can't
add up to more than the total, so a flood of registrations can't use up what withdrawals need.

### Metered requests

Pimlico counts credits for each request, and its [free plan](https://docs.pimlico.io/guides/pricing) has
1,000,000 a month, whether or not the call is sponsored in the end. Three daily caps bound them:

| Setting                 | Counts                                           | Credits each |
| ----------------------- | ------------------------------------------------ | -----------: |
| `quotesPerDay`          | Questions about the price of a call              |          410 |
| `callsPerDay`           | Calls sent to the paymaster, on top of the quote |          800 |
| `RELAY_LOOKUPS_PER_DAY` | Questions about how a call ended                 |           10 |

The functions of the first test vault, with these caps, are in
[`relay-functions.json`](../../packages/vault-abi/relay-functions.json). `RELAY_FUNCTIONS` takes it on one
line, as the [table](#every-variable-for-the-test-vault) shows.

The first two belong to each function in `RELAY_FUNCTIONS`, so one function can't use up what another one
needs. After them the answer is `daily_limit`, for everyone, until the next day (UTC). Past the third, the
relay reads the outcome from the chain, through the RPC node. No request to Pimlico is repeated by itself,
so the caps count all of them except one credit for the check at each start.

The usual values add up to 31,400 credits a day, or 973,400 in 31 days. They allow 6 registrations, 6 private
withdrawals and 3 public returns a day. The relay checks what it can before it asks for a price, and remembers
for 10 minutes a call that needed too much gas.

### A demo day

[`settings/demo-day.json`](settings/demo-day.json) has a second set, for a day on which up to 40 people try the
app. It changes four variables and allows 40 registrations, 40 private withdrawals and the same 3 public returns:

|                             |  Usual | Demo day |
| --------------------------- | -----: | -------: |
| Quotes a day, at 410        |     40 |      108 |
| Paid calls a day, at 800    |     15 |       83 |
| Lookups a day, at 10        |    300 |    1,000 |
| **Credits a day, at most**  | 31,400 |  120,680 |
| `RELAY_ETH_PER_DAY`         |   0.01 |    0.045 |
| `RELAY_REQUESTS_PER_MINUTE` |     60 |      120 |

A person who creates a wallet and withdraws once uses one registration and one withdrawal. A second withdrawal,
or one that spends two payments, uses another.

Each deployment restarts the relay, and in memory it then forgets what the day has used. So a day that starts with
the usual limits, changes to the demo's and goes back can use all three, one after the other:

|                      | Credits, at most | ETH, at most |
| -------------------- | ---------------: | -----------: |
| Usual, before        |           31,400 |         0.01 |
| Demo                 |          120,680 |        0.045 |
| Usual, after         |           31,400 |         0.01 |
| Checks at the starts |                3 |              |
| **The whole day**    |      **183,483** |    **0.065** |

**It fits the free plan only if the other days are quiet.** With every cap used up every day, a month of 31 days
with such a day would need 1,125,483 credits, which is 125,483 too many. So have one demo day a month at most, and
look at Pimlico's dashboard first: there should be 183,483 credits left for the day and 31,400 for each day that
remains. If they run out, Pimlico refuses and the relay answers `sponsor_refused`, but nothing is charged, because
the project has no card.

To turn it on, do these three things and deploy once, when nobody is in the middle of a withdrawal:

1. In Pimlico, raise the policy's **daily** global limit to 110 dollars, for 0.065 ETH at the price of 31 December
   2026 (1,637 dollars), and the limit for each operation to 50. If the price is very different, change both in
   proportion.
2. Remove `RELAY_CLIENT_HEADER` and `RELAY_CLIENT_REQUESTS_PER_MINUTE` if they are set. Phones on one Wi-Fi network
   count as one client, so the limit would stop the whole room.
3. Set these four variables in the host to what the commands print:

```bash
jq -c .RELAY_FUNCTIONS apps/relay/settings/demo-day.json
jq -r 'del(.RELAY_FUNCTIONS) | to_entries[] | "\(.key)=\(.value)"' apps/relay/settings/demo-day.json
```

**To go back**, set the four variables to the values of the [table](#every-variable-for-the-test-vault), put the two
of the limit by client back if they were there, and deploy again. **Leave Pimlico's limits as they are until the next
day.** Its global limit counts the whole day, so with 20 dollars it would refuse every call once the demo has spent
more. The next day, when its dashboard shows a new count, lower them to 20 and 7 dollars. After each of the two
deployments, repeat the [request](#on-railway) that checks the relay.

The relay's day starts at 00:00 UTC, which is still the afternoon or evening before in the Americas. Turn the set on
and off within one UTC day. If it stays on across midnight, its caps can be used once more: another 120,680 credits and 0.045 ETH.

These numbers come from the caps. How many calls the bundler takes at once from one account hasn't been
measured, so try it with a few people first.

### Limit by client

Requests a minute are limited for everyone together, with `RELAY_REQUESTS_PER_MINUTE`. To keep one client
from using all of them, set `RELAY_CLIENT_HEADER` to the header in which the host reports the client's
address, and `RELAY_CLIENT_REQUESTS_PER_MINUTE` to the share of each one. Calls and lookups are counted
apart. An IPv6 client is its /64 network. Without those settings, only the shared limit applies.

This limit is for requests a minute. The daily caps are shared by everyone.

The relay hashes the address with a salt that it makes at start, counts in memory, and forgets the counts
after a minute. The address is never logged or stored. Requests without one valid address share one count, so
don't name a header that holds a list, such as a longer `X-Forwarded-For`.

Phones on one Wi-Fi network count as one client, so the limit has to be off on a [demo day](#a-demo-day).

#### Check the header first

Railway [documents](https://docs.railway.com/networking/public-networking/specs-and-limits) `X-Real-IP` as the
client's address and says no more. Before you set `RELAY_CLIENT_HEADER`, check that Railway writes it itself,
whatever the request brings. The relay can't show it, because it never logs a header, so ask a small service that
sends back what it receives:

1. In the relay's Railway project, add a service from the Docker image `node:26-alpine`. Give it this start
   command and a generated domain:

   ```bash
   node -e "require('http').createServer((q,s)=>s.end(JSON.stringify(q.headers,null,1)+'\n')).listen(process.env.PORT)"
   ```

2. From a computer, ask for your own address, then ask the service twice. The second time, pretend to be someone
   else:

   ```bash
   curl -4 https://checkip.amazonaws.com
   ```

   ```bash
   curl -4 https://<service-domain>
   ```

   ```bash
   curl -4 -H 'X-Real-IP: 203.0.113.7' https://<service-domain>
   ```

3. Open the service's address on a phone that uses mobile data.
4. Delete the service.

`x-real-ip` is right if both answers to the computer have the computer's own address, `203.0.113.7` never shows,
and the phone gets a different one. Then set `RELAY_CLIENT_HEADER` to `x-real-ip` and
`RELAY_CLIENT_REQUESTS_PER_MINUTE` to 20. If any of that fails, or the value is a list, leave both unset. The
shared limit stays either way.

## Who sees what

Calls and results are public on the chain, including the vault's events. What matters is who can connect
them to a person.

| Who       | Sees                                                                                                                                                                                                                   |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Relay     | The call, when it arrived and the origin. With the limit by client, also the address, which it keeps only as a salted hash and for a minute. It logs a fixed code when something fails, and nothing about the request. |
| Its host  | The person's IP address, browser headers and the time. It can match the time with a transaction.                                                                                                                       |
| Store     | Hashes of calls and operations, when each was sent, its cost, its result and the counters. They can be matched with public transactions. Calls stay for a year.                                                        |
| Bundler   | The whole call before it is in a block, from the relay's address. It doesn't see the person's.                                                                                                                         |
| Paymaster | The same as the bundler. Both are Pimlico, which can keep them with the relay's project.                                                                                                                               |
| RPC node  | The call when it is simulated, from the relay's address.                                                                                                                                                               |
| Everyone  | That the relay's account sent the call. All calls share that account, so it doesn't tell people apart.                                                                                                                 |

The host is the weak point: it sees who called and when. Someone who needs to hide that can use Tor or a
VPN, or send the call to the vault another way. Turn off or shorten the host's request logs.

## Settings to create

A maintainer creates these. [.env.example](.env.example) lists every variable.

1. **Relay key.** A new private key that nothing else uses and that holds no funds. It becomes a smart
   account with its first call. Until that call is in a block, the bundler takes one at a time, so send
   one alone before opening the relay.
2. **Pimlico project** with an API key that allows bundler and paymaster methods. Give the project no card
   and no balance: Pimlico sponsors test networks for free, and the key would work on other networks too.
3. **Sponsorship policy**, limited to Base Sepolia, with a global limit and a limit per user operation. They
   are in dollars, and the global one starts again each day only if you choose it. All calls come from the relay's
   one account, so Pimlico's limit per user applies to the relay as a whole.
4. **Limits**, set after measuring the vault's calls. The gas and the money in `.env.example` are
   placeholders. The daily caps fit Pimlico's free plan.
5. **Hosting.** Either one Node process with `RELAY_STORE=memory`, or a serverless function with
   `RELAY_STORE=redis` and an [Upstash](https://upstash.com/docs/redis/features/restapi) database. In
   memory a restart forgets the day's counts, for money and for credits, so keep one process and deploy
   rarely, or use Redis there too. The first test vault uses one process [on Railway](#on-railway). The
   database must not evict keys. A note whose record is lost after it was sent can stay blocked at the relay.
6. **RPC URL** for Base Sepolia, from a node that searches events over 100 blocks. The relay checks that when
   it starts. Also the app's exact origins.

### On Railway

The relay is one service, built from the root of this repository, because its lockfile is there. These go in the
service's settings. There is no file for them here: Railway
[stopped taking `railway.json`](https://docs.railway.com/config-as-code) for new services, and its replacement
needs one more dependency.

| Setting        | Value                                                                                               | Why                                                                                                                                                                                  |
| -------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Root directory | `/`                                                                                                 | The lockfile and the workspace are there                                                                                                                                             |
| Builder        | Railpack                                                                                            | It takes Node 26 and pnpm from `package.json`                                                                                                                                        |
| Build command  | `pnpm --filter @galeon/relay build`                                                                 | Builds only the relay                                                                                                                                                                |
| Start command  | `node apps/relay/dist/node.js`                                                                      | Not a package manager, which [can keep the stop signal][signal]                                                                                                                      |
| Watch paths    | `/apps/relay/src/**`, `/apps/relay/package.json` and `/apps/relay/tsup.config.ts`, one on each line | The relay's own code. Docs, tests or anything else would restart it, and it would forget the day's counts. After a dependency fix that changes only `pnpm-lock.yaml`, deploy by hand |
| Healthcheck    | TCP                                                                                                 | The relay opens its port only if no variable is missing or malformed                                                                                                                 |
| Replicas       | 1                                                                                                   | The records are in its memory                                                                                                                                                        |
| Serverless     | Off                                                                                                 | Sleeping would lose the records too                                                                                                                                                  |
| Restart policy | On failure                                                                                          |                                                                                                                                                                                      |

[signal]: https://docs.railway.com/deployments/troubleshooting/nodejs-sigterm-handling

With the healthcheck, a deployment with a missing or malformed variable fails and the one before it stays. **It
doesn't notice a node, a vault address or a Pimlico key that don't work**, because the relay first uses them when a
request comes. The new deployment then replaces the good one. So after every deployment, also one that only changes
a variable, send this:

```bash
curl -H 'origin: https://app.galeonprotocol.org' -H 'content-type: application/json' \
  -d "{\"id\":\"0x$(printf '%064d' 0)\"}" https://<relay-domain>/status
```

`{"error":"not_found"}` is the good answer. With any other one, go back to the deployment before in Railway. An HTTP
healthcheck wouldn't pass, because the relay answers 403 to any request without the app's origin.

On `SIGTERM` the relay takes no new connections, finishes the open requests and stops, after 110 seconds at most.
Railway gives it [no time for that by default](https://docs.railway.com/deployments/deployment-teardown), so the
table below has a variable for it.

On 2 January 2027 Railway built and started it with these commands, on Node 26.15.1 and pnpm 12.30.1. The code was
uploaded from a clean clone of the reviewed commit with [`railway up`](https://docs.railway.com/cli/up), so Railway
needs no access to GitHub and a push never restarts the relay. The healthcheck and the watch paths aren't set there.

#### If the build has the wrong versions

The build log should name Node 26 and pnpm 12.30.1. If it names others, or the install command fails, change these
and deploy again:

- **Node:** set `RAILPACK_NODE_VERSION` to a whole version, such as `26.15.1`.
- **pnpm:** set `RAILPACK_INSTALL_CMD` to `npx --yes pnpm@12.30.1 install --frozen-lockfile`, and the build command to
  `npx --yes pnpm@12.30.1 --filter @galeon/relay build`. Both ran on Linux without pnpm
  installed. The log can still name another pnpm before that command.

If the build fails earlier, while it installs Node or pnpm themselves, these don't help. Stop there: the relay then
needs a Dockerfile based on `node:26`, as a change of its own with a review.

### Every variable for the test vault

The file names are from the root of the repository. A maintainer pastes the two secrets into Railway, and
[seals](https://docs.railway.com/variables#sealed-variables) them there so that nobody can read them back.

| Variable                               | Value, or where to find it                                                                                  |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `RELAY_CHAIN_ID`                       | `84532`                                                                                                     |
| `RELAY_RPC_URL`                        | `https://base-sepolia-rpc.publicnode.com`                                                                   |
| `RELAY_VAULT_ADDRESS`                  | `addresses.vault` in the public deployment record, and not `vaultCode`                                      |
| `RELAY_VAULT_ABI`                      | What `jq -c . packages/vault-abi/GaleonVault.json` prints                                                   |
| `RELAY_FUNCTIONS`                      | What `jq -c . packages/vault-abi/relay-functions.json` prints                                               |
| `RELAY_ORIGINS`                        | `https://app.galeonprotocol.org`                                                                            |
| `RELAY_PRIVATE_KEY`                    | **Secret.** A new key that nothing else uses, from `echo "0x$(openssl rand -hex 32)"`. It needs no ETH      |
| `RELAY_SENDER`                         | `pimlico`                                                                                                   |
| `PIMLICO_API_KEY`                      | **Secret.** Pimlico's dashboard, under API keys                                                             |
| `PIMLICO_POLICY_ID`                    | Pimlico's dashboard, under sponsorship policies. It starts with `sp_`. It isn't a key, but don't publish it |
| `RELAY_STORE`                          | `memory`                                                                                                    |
| `RELAY_REDIS_URL`, `RELAY_REDIS_TOKEN` | Leave out                                                                                                   |
| `RELAY_MAX_GAS`                        | `8000000`                                                                                                   |
| `RELAY_ETH_PER_DAY`                    | `0.01`                                                                                                      |
| `RELAY_REQUESTS_PER_MINUTE`            | `60`                                                                                                        |
| `RELAY_LOOKUPS_PER_DAY`                | `300`                                                                                                       |
| `RELAY_MAX_DATA_BYTES`                 | `8192`                                                                                                      |
| `RELAY_WAIT_SECONDS`                   | `25`                                                                                                        |
| `RELAY_CLIENT_HEADER`                  | Leave out until [its check](#check-the-header-first) passes. Then `x-real-ip`                               |
| `RELAY_CLIENT_REQUESTS_PER_MINUTE`     | Leave out, or `20` together with the header                                                                 |
| `RAILPACK_NODE_VERSION`                | `26`. `package.json` would also allow a later version                                                       |
| `PORT`                                 | Leave out. Railway sets it                                                                                  |
| `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`  | `120`                                                                                                       |

On 2 January 2027 registrations and withdrawals went through Pimlico within these limits. Their gas isn't written
down yet, so the limits stay generous. If the relay answers
`too_much_gas` to a normal call, raise `RELAY_MAX_GAS`.

### On Vercel

Make a project with `apps/relay` as its root folder, and use Redis. [vercel.json](vercel.json) has the rest. This
hasn't been tried, and the first test vault doesn't use it.

## Run it

```bash
pnpm install --frozen-lockfile
pnpm --filter @galeon/relay build
node --env-file=apps/relay/.env apps/relay/dist/node.js
```

It stops with the name of the variable if a setting is missing or wrong.

## Test it

```bash
pnpm --dir apps/relay/test/local-chain install --frozen-lockfile --ignore-scripts
pnpm --filter @galeon/relay test:coverage
```

The first command installs what the end-to-end test runs on, with its own lockfile: Anvil, the published
EntryPoint 0.8, Pimlico's [Alto](https://github.com/pimlicolabs/alto) bundler and its mock paymaster,
which signs for Pimlico's paymaster contract. The target is the published Uniswap V2 token, because its
signed permits work like a withdrawal: anyone may send one, it fixes the amount, and it works once.

One test asks Pimlico itself to price a call on Base Sepolia. It sends nothing. It is skipped unless
`PIMLICO_API_KEY` and `PIMLICO_POLICY_ID` are set.

## Why these versions

- **EntryPoint 0.8.** Pimlico's bundler and paymaster [both serve it](https://docs.pimlico.io/guides/supported-chains)
  on Base Sepolia. For 0.9 only the bundler does.
- **`Simple7702Account`.** viem includes it, so no other library is needed, and there is no contract to
  deploy. It accepts calls only from its own key and the EntryPoint.
- **viem 2.** It brings its own copies of `@noble` 1.x. viem 3 uses 2.x and isn't released yet.
