// SPDX-License-Identifier: GPL-3.0-or-later
// Compiles the Rust prover twice: with threads, and without them for Node.
// Needs rustup and wasm-bindgen-cli; rust/rust-toolchain.toml picks the compiler.
import { execFile, execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const rust = fileURLToPath(new URL('../rust/', import.meta.url))
const pkg = fileURLToPath(new URL('../wasm/', import.meta.url))
const bindgen = process.env.WASM_BINDGEN ?? 'wasm-bindgen'
const version = 'wasm-bindgen 0.2.130' // the exact version Cargo.toml pins
const found = String(execFileSync(bindgen, ['--version'])).trim()
if (found !== version) throw new Error(`needs ${version}, found ${found}`)

const run = promisify(execFile)
const memory = 2 ** 31 // the most a 32-bit browser reliably reserves
const threadFlags = [
  '-C target-feature=+atomics,+bulk-memory,+mutable-globals',
  '-C link-arg=--shared-memory',
  `-C link-arg=--max-memory=${memory}`,
  '-C link-arg=--import-memory',
  ...['__wasm_init_tls', '__tls_size', '__tls_align', '__tls_base'].map(
    (name) => `-C link-arg=--export=${name}`
  ),
]

async function build(name, target, flags, args) {
  const dir = `target/${name}`
  const cargo = ['build', '--release', '--locked', '--lib', '--target', 'wasm32-unknown-unknown']
  await run('cargo', [...cargo, '--target-dir', dir, ...args], {
    cwd: rust,
    env: {
      ...process.env,
      RUSTFLAGS: [
        `--remap-path-prefix=${homedir()}=~`,
        `--remap-path-prefix=${rust}=.`,
        ...flags,
      ].join(' '),
    },
    maxBuffer: 1 << 26,
  })
  const file = `${rust}${dir}/wasm32-unknown-unknown/release/galeon_prover.wasm`
  // The app serves this file, so it must not name the folders of whoever built it.
  if (readFileSync(file).includes(homedir())) throw new Error('the build names a home folder')
  await run(bindgen, [file, '--target', target, '--out-dir', pkg + name, '--out-name', 'prover'])
}

rmSync(pkg, { recursive: true, force: true })
await Promise.all([
  build('single', 'web', [], []),
  build('threads', 'web', threadFlags, ['--features=parallel', '-Zbuild-std=panic_abort,std']),
])

// The helper imports its package folder, which only bundlers resolve. Name the file instead.
const snippets = `${pkg}threads/snippets/`
for (const dir of readdirSync(snippets)) {
  const file = `${snippets}${dir}/src/workerHelpers.js`
  const text = readFileSync(file, 'utf8')
  const parts = text.split("import('../../..')")
  if (parts.length !== 2) throw new Error('unexpected worker helper')
  writeFileSync(file, parts.join("import('../../../prover.js')"))
}
console.log('built', pkg)
