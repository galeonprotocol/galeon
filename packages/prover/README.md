# @galeon/prover

Makes the wallet's Groth16 proofs over BLS12-381 in the browser. It implements the `Prover` interface of [`@galeon/wallet-core`](../wallet-core) with two engines:

- **arkworks**, written in Rust and compiled to WebAssembly, on up to four threads. It needs an isolated page.
- **snarkjs**, in its own workers. It runs everywhere else, including Safari, Firefox and in-app browsers, and takes over if arkworks breaks.

> **Prototype.** This code has had no security review, and arkworks' Groth16 library [describes itself](https://github.com/arkworks-rs/groth16#readme) as an unreviewed academic prototype. Do not use it with real funds.

## Use

```ts
import { createProver } from '@galeon/prover'
import { proveRequest } from '@galeon/wallet-core'

const prover = createProver({
  arkworksUrl: '/prover/prover.js',
  artifacts: {
    deposit: {
      wasm: { url: '/circuits/deposit.wasm', sha256: '…' },
      zkey: { url: '/circuits/deposit.zkey', sha256: '…' },
    },
  },
})
const { proof, publicSignals } = await proveRequest(prover, request)
```

The app has three things to set up:

1. Serve `wasm/threads/` as static files and pass the address of its `prover.js`. Don't bundle it, because bundlers break its threads.
2. Send `Document-Isolation-Policy: isolate-and-credentialless` with the page. Without it the prover uses snarkjs.
3. Pin the SHA-256 of each circuit file in the app's code. A changed key can leak the witness through the proof, so the hash is the check that matters. The prover refuses a file that doesn't match.

## Behavior

- Proving runs in a worker, one proof at a time, and keeps the last circuit's key in memory.
- Both engines check each proof against the key's own verification key before returning it. `proveRequest` then compares the public signals.
- If arkworks fails to start, crashes or takes longer than `timeoutMs` (90 seconds, counted once the files are here), the same proof is made again with snarkjs, which the prover keeps using. A crash inside one of arkworks' threads shows up as that timeout.
- A download may take 15 minutes. After that the proof fails and the engine stays.
- Errors are `ProverError` with a fixed `code`. Circuit errors can quote private inputs, so they are never passed on.
- The witness is not logged or stored. It isn't wiped from the worker's memory either; `close()` ends the worker.

## Rust code

`rust/src` reads snarkjs's key and witness files with every length, range and curve equation checked, and calls arkworks for the arithmetic. Points are not checked for the right subgroup, because the pinned hash already fixes them. Two steps are written here:

- `reduction.rs`: snarkjs keys use other roots of unity and another form of the quotient than arkworks does.
- `prove.rs`: the final sums. The threaded build of `ark-ec` starts thread pools a browser can't start, so this file splits the points into chunks and calls the library on each. A test holds the result equal to `ark-groth16`'s own for the same randomness.

## Speed and memory

`transact_1x1` (about 26 MB key) on an Apple laptop in headless Chrome, 22 December 2026. Time is the median of the five proofs after the first. Memory is the most the page's process held.

| Threads | arkworks       | snarkjs        |
| ------- | -------------- | -------------- |
| 2       | 2.25 s, 393 MB | 2.23 s, 656 MB |
| 4       | 1.29 s, 417 MB | 1.33 s, 765 MB |
| 8       | 0.77 s, 428 MB | 0.81 s, 973 MB |

The two take the same time, and arkworks needs about half the memory. snarkjs uses every core unless the test limits it, as it does here. Phone times for this build are not measured yet.

[Decision record 0001](../../docs/decisions/0001-2027-architecture.md) reports arkworks ahead of snarkjs. The prototype behind those numbers had its own multi-scalar multiplication. This package calls the library's, because the project doesn't write its own cryptography.

## Build and test

Needs [rustup](https://rustup.rs), `wasm-bindgen-cli` 0.2.130 and Chrome. `rust/rust-toolchain.toml` pins the nightly compiler that threads require.

```bash
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/prover build:wasm
pnpm --filter @galeon/prover build
pnpm --filter @galeon/prover test:keys
pnpm --filter @galeon/prover test:rust
pnpm --filter @galeon/prover test:coverage
pnpm --filter @galeon/prover test:browser
```

`test:keys` makes throwaway keys for the two small circuits in `test/circuit`. To repeat the table, put `<name>.wasm`, `<name>.zkey` and `<name>.input.json` in a folder and run `node test/browser/run.mjs <name> <folder> <threads>`.
