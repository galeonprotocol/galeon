// SPDX-License-Identifier: GPL-3.0-or-later
// Decides whether calldata is one of the calls the relay pays for.
import {
  type Abi,
  type AbiFunction,
  type AbiParameter,
  type Address,
  type Hex,
  concat,
  decodeFunctionData,
  encodeFunctionData,
  keccak256,
  numberToHex,
  stringToBytes,
  toFunctionSelector,
} from 'viem'
import { RelayError } from './errors'

export interface FunctionRule {
  readonly name: string
  /**
   * Paths to the arguments that a valid call can use only once, by kind, such as
   * `{ nullifier: ['inputs.0'] }`. Functions that name the same kind share its values, so what one
   * function spent can't be spent through another.
   */
  readonly once: Readonly<Record<string, readonly string[]>>
  readonly callsPerMinute: number
  /** Most times in a day that the bundler is asked for the price of a call. Each one is metered. */
  readonly quotesPerDay: number
  /** Most calls in a day that go to the paymaster and the bundler, whether or not they land. */
  readonly callsPerDay: number
  /** Most that calls to this function may cost in a day, in wei. */
  readonly dayWei: bigint
}

export interface AllowedCall {
  readonly data: Hex
  readonly rule: FunctionRule
  /** One for each thing that the call spends, sorted. Calls that spend the same thing share it. */
  readonly onceKeys: readonly Hex[]
  /** All of them in one, for the nonce. */
  readonly channel: Hex
  readonly digest: Hex
}

type Components = readonly AbiParameter[]

const isScalar = (type: string) => /^(u?int\d*|bytes\d+|address)$/.test(type)

function findStep(components: Components, step: string): number {
  if (/^\d+$/.test(step)) return Number(step) < components.length ? Number(step) : -1
  const found = components.flatMap((c, i) => (c.name === step ? [i] : []))
  return found.length === 1 ? found[0]! : -1
}

/** Follows a path such as `keys.0` through the parameters. Only a single value may be at its end. */
function readerFor(inputs: Components, path: string): (args: readonly unknown[]) => unknown {
  const [first = '', ...rest] = path.split('.')
  const index = findStep(inputs, first)
  let parameter = inputs[index]
  if (!parameter) throw new Error('no such argument')
  const keys: (string | number)[] = [index]
  for (const step of rest) {
    const array: RegExpMatchArray | null = parameter.type.match(/^(.*)\[(\d*)\]$/)
    if (array) {
      if (!/^\d+$/.test(step) || (array[2] && Number(step) >= Number(array[2])))
        throw new Error('no such element')
      parameter = { ...parameter, type: array[1]! }
      keys.push(Number(step))
      continue
    }
    const components: Components = 'components' in parameter ? parameter.components : []
    const at = findStep(components, step)
    // viem decodes a tuple to an object, or to an array when a component has no name.
    keys.push(components.every((c) => c.name) ? (components[at]?.name ?? '') : at)
    if (!components[at]) throw new Error('no such field')
    parameter = components[at]
  }
  if (!isScalar(parameter.type)) throw new Error('not a single value')
  return (args) =>
    keys.reduce<unknown>((value, key) => (value as Record<string, unknown>)?.[key], args)
}

/** The same text for the same value, whether one function takes it as a number and another as bytes. */
function spendable(value: unknown): string {
  if (typeof value !== 'bigint' && typeof value !== 'number' && typeof value !== 'string')
    throw new Error('not in the call')
  return numberToHex(BigInt.asUintN(256, BigInt(value)), { size: 32 })
}

/** Fails at start if a rule doesn't match the ABI. */
export function createCallFilter(
  vault: Address,
  abi: Abi,
  rules: readonly FunctionRule[],
  maxBytes: number
): (data: Hex) => AllowedCall {
  const bySelector = new Map(
    rules.map((rule) => {
      const matches = abi.filter(
        (item): item is AbiFunction => item.type === 'function' && item.name === rule.name
      )
      const [item] = matches
      if (!item || matches.length > 1) throw new Error('function is not in the ABI exactly once')
      return [
        toFunctionSelector(item),
        {
          rule,
          item,
          read: Object.entries(rule.once).flatMap(([kind, paths]) =>
            paths.map((path) => ({ kind, follow: readerFor(item.inputs, path) }))
          ),
        },
      ]
    })
  )

  return (data) => {
    if ((data.length - 2) / 2 > maxBytes) throw new RelayError('too_large')
    const allowed = bySelector.get(data.slice(0, 10).toLowerCase() as Hex)
    if (!allowed) throw new RelayError('call_not_allowed')
    const { rule, item, read } = allowed
    let values: string[]
    try {
      const { args = [] } = decodeFunctionData({ abi: [item], data })
      // One call has one encoding here, so spare bytes can't make a copy look like a new call.
      const again = encodeFunctionData({ abi: [item], args })
      if (again !== data.toLowerCase()) throw new Error('not canonical')
      values = read.map(({ kind, follow }) => `${kind}:${spendable(follow(args))}`)
    } catch {
      throw new RelayError('call_not_allowed')
    }
    const lower = data.toLowerCase() as Hex
    // The vault is part of each key, so a new vault starts with a clean count.
    const keys = values.map((value) => keccak256(stringToBytes(`${vault}:${value}`.toLowerCase())))
    const onceKeys = [...new Set(keys)].sort()
    return {
      data: lower,
      rule,
      onceKeys,
      channel: keccak256(concat(onceKeys)),
      digest: keccak256(lower),
    }
  }
}
