# @galeon/prover

Makes the wallet's Groth16 proofs over BLS12-381 in the browser. It implements the `Prover` interface of [`@galeon/wallet-core`](../wallet-core) with two engines:

- **arkworks**, written in Rust and compiled to WebAssembly, on up to eight threads. It needs an isolated page.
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
- `load(circuit)` downloads a circuit's files ahead of the first proof, about 29 MB for `transact_1x1`, unless they are [on the device](#files-on-the-device). A proof waits for a download in progress and fails if it does. If the download had failed before, the proof downloads the files itself.
- A download has no time limit while data keeps coming. After `stallMs` without any (30 seconds) or an error, the file is tried once more from the start. If that fails too, so does the proof, and the engine stays.
- Errors are `ProverError` with a fixed `code`. Circuit errors can quote private inputs, so they are never passed on.
- The input, the witness and the proof are never logged or stored. The witness isn't wiped from the worker's memory either; `close()` ends the worker.

## Files on the device

Circuit files stay on the device after the first download, in the browser's [Cache Storage](https://developer.mozilla.org/en-US/docs/Web/API/CacheStorage), so the next visit doesn't download them.

- Only files whose hash was just checked go in, each under its own SHA-256, in a cache of their own called `galeon-circuit-files`. The code that stores takes nothing else.
- The worker checks the hash again every time it reads a file. One that changed or is incomplete is deleted and downloaded again.
- `load` deletes the files that the page's `artifacts` no longer list, so a new pinned hash removes the old file. It leaves the ones that another open page uses, which that page says with a [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API). Where a browser has no locks, nothing is deleted.
- Storing goes on in the background, so neither `load` nor a proof waits for it. Once a circuit's files are there, the page's copy in memory goes. A proof that had to download a file by itself stores it after it is made.
- Storage is never needed. When it is full, blocked, cleared or takes more than 5 seconds to answer, the prover downloads. What `load` downloaded and couldn't store stays in memory until the page closes.
- **One limit:** if storage is cleared while a page is open, its next proof has to download the files. If a new build with other keys went online meanwhile, the old ones may no longer be there, and that proof fails. Before, the files stayed in the page's memory.
- The browser can delete the files when the device runs out of space, and Safari does after seven days without a visit. The prover doesn't ask to keep them for longer, because Firefox shows the person a question for that. A private window deletes them when it closes.

## Rust code

`rust/src` reads snarkjs's key and witness files with every length, range and curve equation checked, and calls arkworks for the arithmetic. Points are not checked for the right subgroup, because the pinned hash already fixes them. Two steps are written here:

- `reduction.rs`: snarkjs keys use other roots of unity and another form of the quotient than arkworks does.
- `prove.rs`: the final sums. The threaded build of `ark-ec` starts thread pools a browser can't start, so this file splits the points into chunks and calls the library on each. A test holds the result equal to `ark-groth16`'s own for the same randomness.

## Speed and memory

`transact_1x1` (about 26 MB key), measured on 22 December 2026. Times include the witness and are the median of the proofs after the first. Memory is the most the page's process held.

On the reference low-end Android phone, a Samsung Galaxy A07 (8 cores, 3.6 GB of memory, Chrome 159):

| Threads | arkworks        | snarkjs         |
| ------- | --------------- | --------------- |
| 2       | 14.1 s, 332 MiB | 13.8 s, 432 MiB |
| 4       | 11.2 s, 345 MiB | 12.4 s, 461 MiB |
| 8       | 8.1 s, 358 MiB  | 9.2 s, 593 MiB  |

The first proof after opening the page takes about 1.5 to 3.5 seconds more, with the files coming over USB. The package gives arkworks 8 threads by default, or one per core on a phone with fewer. snarkjs uses every core. At 8 threads the phone made proofs back to back for 10 minutes, on a smaller research circuit, without slowing down. It was charging over USB.

Both tables in this part were measured before the files stayed on the device.

On an Apple laptop in headless Chrome:

| Threads | arkworks        | snarkjs         |
| ------- | --------------- | --------------- |
| 2       | 2.25 s, 393 MiB | 2.23 s, 656 MiB |
| 4       | 1.29 s, 417 MiB | 1.33 s, 765 MiB |
| 8       | 0.77 s, 428 MiB | 0.81 s, 973 MiB |

In both tables the test limits snarkjs to the same number of threads. arkworks is about 10% faster on the phone at 4 and 8 threads and level with snarkjs on the laptop. It uses less memory on both.

[Decision record 0001](../../docs/decisions/0001-2027-architecture.md) reports arkworks well ahead of snarkjs. The prototype behind those numbers took 6.5 seconds on this phone at 4 threads, without the witness, and had its own multi-scalar multiplication. This package calls the library's, because the project doesn't write its own cryptography.

### With the files on the device

`transact_1x1` on 30 December 2026, in headless Chrome on a Linux server with 4 cores and 4 threads of arkworks, with the page's thread slowed down 4 times and the files coming from the same computer. Each number is the median of 3 visits, from `load` to a finished proof. "All of Chrome" adds up its processes, which share part of that memory.

| Visit                      | Downloads | Files ready | Proof done | Page process | All of Chrome |
| -------------------------- | --------- | ----------- | ---------- | ------------ | ------------- |
| Without storage, as before | 2         | 0.46 s      | 4.8 s      | 369 MB       | 1,145 MB      |
| First visit, storing       | 2         | 0.45 s      | 5.0 s      | 353 MB       | 1,130 MB      |
| Next visit                 | 0         | 0.02 s      | 4.7 s      | 304 MB       | 1,058 MB      |

Proof times moved by up to 0.7 s between equal runs, so only the time of the files and the memory of the next visit show a difference. The slowdown barely reaches the prover, because Chrome applies it to the page's thread and not to the workers. These numbers leave out the network, which is where a phone gains most.

**The reference phone hasn't been measured with this.** With the phone connected by USB, USB debugging on, `adb` installed and the [circuit files](../circuits/README.md#download-the-other-files) downloaded:

```bash
pnpm --filter @galeon/prover measure --phone
```

Open the address it prints in Chrome on the phone and leave the screen on. The page goes through nine visits by itself, and the computer prints the table. Without `--phone` it runs here. The part that reads the phone's memory with `adb` hasn't been tried on a phone.

## Build and test

Needs [rustup](https://rustup.rs), `wasm-bindgen-cli` 0.2.130 and Chrome. `rust/rust-toolchain.toml` pins the nightly compiler that threads require.

```bash
pnpm --filter @galeon/wallet-core build
pnpm --filter @galeon/prover build:wasm
pnpm --filter @galeon/prover build:native
pnpm --filter @galeon/prover build
pnpm --filter @galeon/prover test:keys
pnpm --filter @galeon/prover test:rust
pnpm --filter @galeon/prover test:coverage
pnpm --filter @galeon/prover test:browser
```

`build:native` compiles the same prover as a program for this computer. Only tests use it, because it makes a proof on one core in about a third of the time WebAssembly takes.

`test:keys` makes throwaway keys for the two small circuits in `test/circuit`. To repeat the table, put `<name>.wasm`, `<name>.zkey` and `<name>.input.json` in a folder and run `node test/browser/run.mjs <name> <folder> <threads>`.
