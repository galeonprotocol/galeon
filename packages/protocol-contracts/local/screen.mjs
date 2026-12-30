// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-079
//
// What the operator sees before typing an address: who gets which power, with which values, and what it costs.
import { same } from './chain.mjs'

/** An amount of ETH, rounded down to a billionth. */
export const ether = (wei) => (Number(wei / 10n ** 9n) / 1e9).toString() + ' ETH'

/** An amount of USDC, which has six decimals. */
export function usdc(amount) {
  const [whole, rest] = [BigInt(amount) / 1_000_000n, BigInt(amount) % 1_000_000n]
  const decimals = rest ? '.' + String(rest).padStart(6, '0').replace(/0+$/, '') : ''
  return whole.toLocaleString('en-US') + decimals + ' USDC'
}

const line = (name, value) => `  ${name.padEnd(21)}${value}`

/** What the deployer has, and the most that it can spend now. */
export function showMoney(say, deployer, { price, most, balance }) {
  say(line('Deployer', `${deployer}, with ${ether(balance)}`))
  say(line('It can spend at most', `${ether(most)}, at up to ${price.highest} wei per gas`))
}

export function requireMoney({ most, balance }) {
  if (balance >= most) return
  throw new Error(
    `Refused: the deployer does not have enough ETH for all of it. It has ${ether(balance)}, and needs ${ether(most)}`
  )
}

/** Who can take the money, in one plain sentence. */
function warning({ deployer, settingsAdmin, upgradeAdmin }) {
  if (!same(upgradeAdmin, deployer)) {
    return "The upgrade admin can change the vault's code and take all the test money in it."
  }
  const more = same(settingsAdmin, deployer) ? ' It can also change every setting.' : ''
  return "This one key can change the vault's code and take all the test money in it." + more
}

/** The whole decision on one screen of 24 lines. The address to type comes last. */
export function showPlan(say, { copy, commit, settings, money, vault }) {
  const { deployer, settingsAdmin, upgradeAdmin } = settings
  const admin = (address) => address + (same(address, deployer) ? ', the deployer' : '')
  const network = copy
    ? 'A copy of Base Sepolia on this machine'
    : 'Base Sepolia, a public test network'
  say('')
  say(`${network}, chain ${settings.chainId}`)
  showMoney(say, deployer, money)
  say(line('Settings admin', admin(settingsAdmin)))
  say(line('Upgrade admin', admin(upgradeAdmin)))
  say(warning(settings))
  say(line('Approvals publisher', settings.approvalsPublisher))
  say(line('Encryption key', settings.approvalsEncryptionKey))
  say(line('Token', settings.token))
  say(line('Cap', usdc(settings.cap)))
  say(line('Largest deposit', usdc(settings.maxDeposit)))
  say(line('Settings maximum', usdc(settings.settingsMax) + ', which nobody can change later'))
  say(line('Vault version', settings.version))
  say(line('Built from commit', commit))
  say('Planned vault: ' + vault)
}
