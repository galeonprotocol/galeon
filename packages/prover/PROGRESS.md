# Prover progress

## Done

- arkworks prover in Rust and WebAssembly for snarkjs keys on BLS12-381, with threads.
- snarkjs fallback behind the same interface, chosen by page isolation and used when arkworks breaks.
- Pinned hashes for circuit files, checked input, and a check of every proof before it leaves.
- Tests with real proofs, valid and altered, on both engines, and a run in Chrome.

## Not done

- No phone times for this build. [#28](https://github.com/galeonprotocol/galeon/issues/28) sets the budget.
- No published circuit files. `packages/circuits` will build them; until then the wallet's circuits come from `research/2027/bls12-381`.
- No security review.

## Next

- Time both engines on the reference phone. They take the same time on a laptop, so decide there whether arkworks' lower memory is reason enough to keep it as the default.
- A cache for circuit files, so a phone downloads each key once.
