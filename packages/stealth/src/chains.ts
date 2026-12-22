/**
 * The networks a stealth meta-address can name. This is the package's only
 * list of them.
 */

// Short names as registered in ethereum-lists/chains, keyed by chain ID.
// ERC-5564 uses the short name to say which chain to pay on.
const SHORT_NAMES = {
  8453: 'base',
  84532: 'basesep',
} as const

/** Base (8453) or Base Sepolia (84532). */
export type SupportedChainId = keyof typeof SHORT_NAMES

/** A supported network's registered short name. */
export type ChainShortName = (typeof SHORT_NAMES)[SupportedChainId]

/**
 * The text a meta-address starts with on a network, up to its hex.
 *
 * @throws Error if the chain ID is not supported
 */
export function metaAddressPrefix(chainId: SupportedChainId): `st:${ChainShortName}:0x` {
  // hasOwn coerces its key, so the type is checked too
  if (typeof chainId !== 'number' || !Object.hasOwn(SHORT_NAMES, chainId)) {
    throw new Error(`Unsupported chain ID for stealth meta-addresses: ${String(chainId)}`)
  }
  return `st:${SHORT_NAMES[chainId]}:0x`
}
