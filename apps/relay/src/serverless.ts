// SPDX-License-Identifier: GPL-3.0-or-later
import { ConfigError, readConfig } from './config'
import { createRelayHandler } from './create'

const config = readConfig(process.env)
// Each instance would count on its own, so together they would pass every limit.
if (config.store.kind === 'memory')
  throw new ConfigError('RELAY_STORE', 'must be redis in a serverless function')

export default { fetch: createRelayHandler(config) }
