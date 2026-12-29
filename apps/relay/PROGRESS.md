# Relay progress

## Done

- Handler that runs on Node and as a serverless function, with one endpoint that sends and one that looks up a hash.
- User operations from one EIP-7702 account on EntryPoint 0.8, with Pimlico as bundler and paymaster, and a funded test account behind the same interface.
- Allow list read from a configured ABI, simulation before sponsoring, and limits for gas, calls per minute and cost per day.
- One payment for each spendable thing, whichever function spends it, enforced by the EntryPoint's nonce and by the store.
- After a revert, another attempt only when the chain proves that the first had no effect.
- End-to-end tests with the real EntryPoint, Pimlico's bundler and its paymaster contract on a local chain.

## Not done

- Not deployed. The settings a maintainer creates are in the [README](README.md#settings-to-create).
- Not run against Pimlico's service. The test for it needs a key, so it is skipped by default.
- Not run on Vercel. `vercel.json` and `api/relay.js` follow its documentation.
- The vault's ABI is in `packages/vault-abi`, but the relay hasn't been run with it or measured the gas of the vault's calls, so the limits in `.env.example` are placeholders.
- No security review.

## Next

- Configure the vault's functions once its ABI is published, then measure their gas and set the limits.
- Connect the recipient app.
