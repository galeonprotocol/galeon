// SPDX-License-Identifier: GPL-3.0-or-later
// The contract's side of its ABI, for tests. It uses viem, the relay's library, and none of the
// app's encoding, so that a mistake in one shows in the other.
import { createRequire } from 'node:module'
import abi from '@galeon/vault-abi/GaleonVault.json'
import type { Proof } from '@galeon/wallet-core'

type Hex = `0x${string}`
type Args = Readonly<Record<string, unknown>>
interface Inputs {
  readonly name: string
  readonly inputs: readonly { readonly name: string; readonly indexed?: boolean }[]
}
interface Viem {
  decodeFunctionData(x: object): { functionName: string; args?: readonly unknown[] }
  encodeFunctionData(x: object): Hex
  encodeFunctionResult(x: object): Hex
  decodeFunctionResult(x: object): unknown
  encodeErrorResult(x: object): Hex
  encodeEventTopics(x: object): Hex[]
  encodeAbiParameters(types: readonly object[], values: readonly unknown[]): Hex
  decodeEventLog(x: object): { eventName: string; args: Args }
}
const relay = new URL('../../../relay/package.json', import.meta.url)
const viem = createRequire(relay)('viem') as Viem

const entry = (type: string, name: string): Inputs => {
  const found = abi.find((x) => x.type === type && x.name === name)
  if (!found) throw new Error(`no ${type} ${name} in the ABI`)
  return found as Inputs
}
const inOrder = (type: string, name: string, args: Args) =>
  entry(type, name).inputs.map((input) => args[input.name])

/** Which function a call names, and its arguments by name. */
export function callOf(data: string): { readonly name: string; readonly args: Args } {
  const { functionName: name, args = [] } = viem.decodeFunctionData({ abi, data })
  return {
    name,
    args: Object.fromEntries(entry('function', name).inputs.map((x, i) => [x.name, args[i]])),
  }
}
export const encodeCall = (name: string, args: Args): string =>
  viem.encodeFunctionData({ abi, functionName: name, args: inOrder('function', name, args) })

/** What a function gives back. */
export const answer = (name: string, result: unknown): string =>
  viem.encodeFunctionResult({ abi, functionName: name, result })
export const readAnswer = (name: string, data: string): Args =>
  viem.decodeFunctionResult({ abi, functionName: name, data }) as Args

export const refuse = (name: string, args: Args = {}): string =>
  viem.encodeErrorResult({ abi, errorName: name, args: inOrder('error', name, args) })

export interface Log {
  readonly topics: readonly string[]
  readonly data: string
}
export function logOf(name: string, args: Args): Log {
  const plain = entry('event', name).inputs.filter((x) => !x.indexed)
  return {
    topics: viem.encodeEventTopics({ abi, eventName: name, args }),
    data: viem.encodeAbiParameters(
      plain,
      plain.map((x) => args[x.name])
    ),
  }
}
/** The same log with some of what it says changed, if it is this event. */
export function edited<T extends Log>(log: T, name: string, change: Args): T {
  const { eventName, args } = viem.decodeEventLog({ abi, topics: log.topics, data: log.data })
  return eventName === name ? { ...log, ...logOf(name, { ...args, ...change }) } : log
}

/** A proof as snarkjs has it, from the vault's 512 bytes. */
export function proofOf(bytes: string, publicSignals: readonly unknown[]): Proof {
  const at = (i: number) => String(BigInt('0x' + bytes.slice(2 + 128 * i, 130 + 128 * i)))
  if (bytes.length !== 2 + 128 * 8) throw new Error('proof length')
  const proof = {
    pi_a: [at(0), at(1), '1'],
    pi_b: [
      [at(2), at(3)],
      [at(4), at(5)],
      ['1', '0'],
    ],
    pi_c: [at(6), at(7), '1'],
    ...{ protocol: 'groth16', curve: 'bls12381' },
  }
  return { proof, publicSignals: publicSignals.map(String) }
}
