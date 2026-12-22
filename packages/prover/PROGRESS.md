# Prover progress

## Done

- arkworks prover in Rust and WebAssembly for snarkjs keys on BLS12-381, with threads.
- snarkjs fallback behind the same interface, chosen by page isolation and used when arkworks breaks.
- Pinned hashes for circuit files, checked input, and a check of every proof before it leaves.
- Tests with real proofs, valid and altered, on both engines, and a run in Chrome.

## Not done

- No time budget yet. [#28](https://github.com/galeonprotocol/galeon/issues/28) sets it. On the reference phone a withdrawal takes 11.2 s with arkworks at 4 threads and 8.1 s at 8.
- Not timed on the second phone, without the cable, or in a long run.
- No published circuit files. `packages/circuits` will build them; until then the wallet's circuits come from `research/2027/bls12-381`.
- No security review.

## Next

- Decide the default number of threads. 8 is about 3 s faster than 4 on the reference phone, and needs a long run for heat first.
- A cache for circuit files, so a phone downloads each key once.
