# Relay progress

## Done

- Handler that runs on Node and as a serverless function, with one endpoint that sends and one that looks up a hash.
- User operations from one EIP-7702 account on EntryPoint 0.8, with Pimlico as bundler and paymaster, and a funded test account behind the same interface.
- Allow list read from a configured ABI, simulation before sponsoring, and limits for gas, calls per minute and cost per day.
- One payment for each spendable thing, whichever function spends it, enforced by the EntryPoint's nonce and by the store.
- After a revert, another attempt only when the chain proves that the first had no effect.
- Daily caps on the requests that Pimlico meters, checked before it is asked, with an end-to-end test that adds up the credits.
- An optional limit by client, on a salted hash that stays in memory.
- Open requests finish when the host stops the relay.
- End-to-end tests with the real EntryPoint, Pimlico's bundler and its paymaster contract on a local chain.

- Every setting for Railway and for the first test vault, and a second set of limits for a demo day. Tests start the relay with both.
- Online on Railway since 2 January 2027, for the first test vault. It reaches the node, the vault and Pimlico, and that day it sent registrations and two private withdrawals from the published app, paid by Pimlico.

## Not done

- The automated test against Pimlico's own service needs a key, so it is skipped by default.
- The limit by client is off. Railway's client header has to be [checked there](README.md#check-the-header-first) first.
- Not run on Vercel. `vercel.json` and `api/relay.js` follow its documentation.
- The gas of the vault's calls through Pimlico isn't written down, so the gas and money limits are placeholders.
- No security review.

## Next

- Measure the gas of the vault's calls and set the limits.
- Keep the records in a database before testers outside the team use it on their own. A demo with the team there can go without, as the [launch guide](../../docs/launch-test-network.md#9-before-you-invite-people) explains.
