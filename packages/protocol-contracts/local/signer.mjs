// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-066
//
// Signs with an encrypted keystore. `cast` opens it and asks for the password itself, so neither the
// password nor the key ever passes through here. `cast` signs without a node, and gets none.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { same } from './chain.mjs'
import { BASE_SEPOLIA } from './settings.mjs'

/** An address where nothing listens. `cast` wants one, and doesn't use it when every field is given. */
const NO_NODE = 'http://127.0.0.1:9'

/** Which keystore, as options of `cast`. */
export function keystoreOptions({ account, keystore }) {
  if (Boolean(account) === Boolean(keystore)) {
    throw new Error('Name the keystore with --account <name> or --keystore <file>, not both')
  }
  if (account && !/^\w[\w.-]*$/.test(account)) throw new Error('Wrong account name')
  return account ? ['--account', account] : ['--keystore', resolve(keystore)]
}

/** Runs `cast` with a clean environment and in an empty folder, so no variable or `.env` changes anything. */
function cast(args) {
  const { PATH, HOME, TERM = 'dumb' } = process.env
  const cwd = mkdtempSync(join(tmpdir(), 'galeon-sign-'))
  try {
    return execFileSync('cast', args, {
      cwd,
      env: { PATH, HOME, TERM },
      encoding: 'utf8',
      stdio: ['inherit', 'pipe', 'inherit'], // the terminal, for the password
    }).trim()
  } catch {
    // Its own message is already on the terminal. The error of Node would repeat the whole command.
    throw new Error('cast did not sign. Nothing was sent for this step')
  } finally {
    rmSync(cwd, { recursive: true })
  }
}

/** A function that signs one creation. `options` comes from `keystoreOptions`. */
export const castSigner = (options) => (transaction) =>
  cast([
    'mktx',
    ...['--rpc-url', NO_NODE],
    ...['--chain', String(BASE_SEPOLIA.chainId)],
    ...['--nonce', String(transaction.nonce)],
    ...['--gas-limit', String(transaction.gas)],
    ...['--gas-price', String(transaction.highest)],
    ...['--priority-gas-price', String(transaction.tip)],
    ...options,
    ...['--create', transaction.data],
  ])

/** Reads a signed transaction again, and refuses any field that isn't as planned. Returns its hash. */
export function inspect(raw, transaction, deployer) {
  if (!/^0x[0-9a-f]+$/.test(raw)) throw new Error('cast gave no signed transaction')
  const { data } = JSON.parse(
    execFileSync('cast', ['decode-transaction', '--json', raw], { encoding: 'utf8' })
  )
  if (!same(data.signer, deployer)) {
    throw new Error(`Refused: the keystore is of ${data.signer}, and the deployer is ${deployer}`)
  }
  const expected = {
    chainId: BASE_SEPOLIA.chainId,
    nonce: transaction.nonce,
    gas: transaction.gas,
    maxFeePerGas: transaction.highest,
    maxPriorityFeePerGas: transaction.tip,
    value: 0,
  }
  for (const [name, value] of Object.entries(expected)) {
    if (BigInt(data[name]) !== BigInt(value))
      throw new Error('Refused: signed with another ' + name)
  }
  if (data.to !== null || !same(data.input, transaction.data)) {
    throw new Error('Refused: signed with other data')
  }
  return data.hash
}
