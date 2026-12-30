// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-069
//
// Sends planned creations one by one, and finds out how far an earlier run came. Every step has a fixed
// nonce, so however often a step is sent, the network accepts it once.
import { rpc, same } from './chain.mjs'
import { nextNonce, settledReceipt, wait } from './network.mjs'
import { inspect } from './signer.mjs'

/**
 * How long to wait for a receipt, how often to look, and how often at least, however little time that was, for
 * example on a computer that was asleep.
 */
export const TIMES = { receipt: 300_000, look: 1000, looks: 10 }

const AGAIN = 'Run the same command again to continue'

/** Refuses a receipt that isn't of this step. */
function requireCreated(receipt, { name }, plan) {
  if (receipt.status !== '0x1') {
    throw new Error(`The transaction of ${name} failed: ${receipt.transactionHash}`)
  }
  if (!same(receipt.contractAddress, plan.at[name])) {
    throw new Error('The network created another address for ' + name)
  }
  return receipt
}

async function findReceipt(node, hashes) {
  for (const hash of hashes) {
    const receipt = await settledReceipt(node, hash)
    if (receipt && !same(receipt.transactionHash, hash)) {
      throw new Error('The node answered with the receipt of another transaction')
    }
    if (receipt) return receipt
  }
  return null
}

/** Waits for one of the transactions that were signed for a step. */
async function waitForReceipt(node, step, plan, hashes, times) {
  const end = Date.now() + times.receipt
  for (let looks = 1; ; looks++) {
    const receipt = await findReceipt(node, hashes)
    if (receipt) return requireCreated(receipt, step, plan)
    if (looks >= times.looks && Date.now() > end) {
      throw new Error(
        `No receipt yet for ${step.name}: ${hashes.at(-1)}. ${AGAIN}. If this stays, look up the deployer in an explorer: something else may have used nonce ${step.nonce}`
      )
    }
    await wait(times.look)
  }
}

/**
 * The receipts of the steps that an earlier run sent, by the hashes it wrote down. It waits for one that is
 * still on its way. A nonce that something else used ends this plan for good.
 */
export async function settle(node, plan, attempts, times = TIMES) {
  const receipts = {}
  for (const step of plan.steps) {
    const hashes = attempts[step.name] ?? []
    let receipt = await findReceipt(node, hashes)
    if (!receipt) {
      const { deployer } = plan.settings
      const isUsed = (await nextNonce(node, deployer)) > step.nonce
      const isOnItsWay = (await nextNonce(node, deployer, 'pending')) > step.nonce
      if (isUsed && !hashes.length) {
        throw new Error(
          `This deployment can't continue: the deployer used nonce ${step.nonce}, meant for ${step.name}, for something else`
        )
      }
      if (!hashes.length || !(isUsed || isOnItsWay)) break
      receipt = await waitForReceipt(node, step, plan, hashes, times)
    }
    receipts[step.name] = requireCreated(receipt, step, plan)
  }
  return receipts
}

/**
 * Signs one step, sends it and waits for it. `keep` writes the hash down first, and returns every hash of this
 * step, because an earlier one can still arrive.
 */
export async function sendStep(node, plan, step, { price, sign, keep, times = TIMES }) {
  const transaction = { ...step, ...price }
  const raw = await sign(transaction)
  const hash = inspect(raw, transaction, plan.settings.deployer)
  const hashes = keep(hash)
  try {
    const answer = await rpc(node, 'eth_sendRawTransaction', raw)
    if (!same(answer, hash)) throw new Error('the node answered with another hash')
  } catch (error) {
    // The node may have it from the first of several tries, and may even have put it in a block already.
    if (!/already (known|imported)|nonce too low/i.test(error.message)) {
      throw new Error(`${step.name} may not have been sent: ${error.message}. ${AGAIN}`)
    }
  }
  return waitForReceipt(node, step, plan, hashes, times)
}
