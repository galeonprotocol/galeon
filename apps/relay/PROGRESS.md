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

## Not done

- Not deployed. The [launch guide](../../docs/launch-test-network.md) has the steps, and the README [every variable](README.md#every-variable-for-the-test-vault).
- Not run against Pimlico's service. The test for it needs a key, so it is skipped by default.
- Not run on Railway. Its client header has to be [checked there](README.md#check-the-header-first) before the limit by client is turned on.
- Not run on Vercel. `vercel.json` and `api/relay.js` follow its documentation.
- The relay sent the vault's calls on a local copy of Base Sepolia, paid from a test account. Their gas through Pimlico isn't measured, so the gas and money limits are placeholders.
- No security review.

## Next

- Deploy it, measure the gas of the vault's calls and set the limits.
- Keep the records in a database before testers outside the team use it on their own. A demo with the team there can go without, as the [launch guide](../../docs/launch-test-network.md#9-before-you-invite-people) explains.
