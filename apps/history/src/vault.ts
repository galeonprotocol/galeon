// SPDX-License-Identifier: GPL-3.0-or-later
// How to read the vault. This is the app's own code, so that the service and the app can't disagree
// about what a log says. Nothing else here imports from the app.
export { galeonVault } from '../../app/src/chain/galeon-vault.js'
export { walletEvents } from '../../app/src/chain/events.js'
export { TEST_CHAINS } from '../../app/src/chain/network.js'
export {
  type Block,
  type RawLog,
  type Transport,
  MOST_PAGES,
  Rpc,
  httpTransport,
} from '../../app/src/chain/rpc.js'
export { ConnectionError } from '../../app/src/vault/vault.js'
