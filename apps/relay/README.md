# Relay

Sends people's registrations and withdrawals to the first test vault on Base Sepolia, while a
paymaster pays the gas. People never need ETH.

It is for test networks only, hasn't been deployed and has had no security review. The vault's
contract is written but not deployed. Its functions come from configuration, and the tests use a
neutral published contract.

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
line.

The first two belong to each function in `RELAY_FUNCTIONS`, so one function can't use up what another one
needs. After them the answer is `daily_limit`, for everyone, until the next day (UTC). Past the third, the
relay reads the outcome from the chain, through the RPC node. No request to Pimlico is repeated by itself,
so the caps count all of them except one credit for the check at each start.

The values in `.env.example` add up to 31,400 credits a day, or 973,400 in 31 days. They allow 15 paid calls
a day, so raise them for a day with more, and lower them after it. The relay checks what it can before it
asks for a price, and remembers for 10 minutes a call that needed too much gas.

### Limit by client

Requests a minute are limited for everyone together, with `RELAY_REQUESTS_PER_MINUTE`. To keep one client
from using all of them, set `RELAY_CLIENT_HEADER` to the header in which the host reports the client's
address, and `RELAY_CLIENT_REQUESTS_PER_MINUTE` to the share of each one. Calls and lookups are counted
apart. An IPv6 client is its /64 network. Without those settings, only the shared limit applies.

This limit is for requests a minute. The daily caps are shared by everyone.

The relay hashes the address with a salt that it makes at start, counts in memory, and forgets the counts
after a minute. The address is never logged or stored. Requests without one valid address share one count, so
don't name a header that holds a list, such as a longer `X-Forwarded-For`.

Before you turn it on, check on the deployed relay that the host sets this header itself, whatever the request
brings, and that it holds the client's address and not that of a proxy or CDN. On Railway the header is
`X-Real-IP`. Its [documentation](https://docs.railway.com/networking/public-networking/specs-and-limits) says
that it identifies the client's address and nothing more, so we couldn't confirm the rest from it. The shared
limit stays either way.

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
3. **Sponsorship policy**, limited to Base Sepolia, with a global limit and a limit per user operation. All
   calls come from the relay's one account, so Pimlico's limit per user applies to the relay as a whole.
4. **Limits**, set after measuring the vault's calls. The gas and the money in `.env.example` are
   placeholders. The daily caps fit Pimlico's free plan.
5. **Hosting.** Either one Node process with `RELAY_STORE=memory`, or a serverless function with
   `RELAY_STORE=redis` and an [Upstash](https://upstash.com/docs/redis/features/restapi) database. In
   memory a restart forgets the day's counts, for money and for credits, so keep one process and deploy
   rarely, or use Redis there too. The database must not evict keys. A note whose record is lost after it was
   sent can stay blocked at the relay.
6. **RPC URL** for Base Sepolia, from a node that searches events over 100 blocks. The relay checks that when
   it starts. Also the app's exact origins.

On Vercel, make a project with `apps/relay` as its root folder. [vercel.json](vercel.json) has the rest.
This hasn't been tried yet.

On Railway, start it with `node apps/relay/dist/node.js` and not through a package manager, which
[can keep the signal](https://docs.railway.com/deployments/troubleshooting/nodejs-sigterm-handling) from it.
On `SIGTERM` the relay takes no new connections, finishes the open requests and stops, after 110 seconds at most. Railway gives it
[no time for that by default](https://docs.railway.com/deployments/deployment-teardown), so set
`RAILWAY_DEPLOYMENT_DRAINING_SECONDS` to 120. This hasn't been tried yet either.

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
