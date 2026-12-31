# Prover progress

## Done

- arkworks prover in Rust and WebAssembly for snarkjs keys on BLS12-381, with threads.
- The same prover as a program, for the app's tests.
- snarkjs fallback behind the same interface, chosen by page isolation and used when arkworks breaks.
- Pinned hashes for circuit files, checked input, and a check of every proof before it leaves.
- Circuit files can be downloaded before the first proof, and stay on the device between visits. Each one is checked against its pinned hash whenever it is read. Without storage they stay in memory until the page closes. A download that stalls for 30 seconds is tried once more, and a slow one that keeps moving has no time limit.
- No proof without randomness, and 64 bytes of it for each blinding, both tested.
- Tests with real proofs, valid and altered, on both engines, and a run in Chrome.

## Not done

- No time budget yet. [#28](https://github.com/galeonprotocol/galeon/issues/28) sets it. On the reference phone a withdrawal takes 8.1 s with arkworks at the default 8 threads.
- Not timed on the second phone or without the cable.
- No published circuit files. `packages/circuits` builds them and has throwaway keys for the first test vault, stored as a workflow artifact.
- Neither the times nor the memory with the files on the device are measured on the reference phone. `measure --phone` does it, and hasn't been tried on a phone.
- No security review.

## Next

- Measure the stored files on the reference phone, [#94](https://github.com/galeonprotocol/galeon/issues/94).
