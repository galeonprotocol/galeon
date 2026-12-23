// SPDX-License-Identifier: GPL-3.0-or-later
import { ConfigError, readConfig } from './config'
import { createRelayHandler } from './create'
import { createNodeServer } from './node-server'

try {
  const port = Number(process.env.PORT ?? 8787)
  createNodeServer(createRelayHandler(readConfig(process.env))).listen(port, () => {
    console.log(`relay: listening on port ${port}`)
  })
} catch (error) {
  console.error(error instanceof ConfigError ? `relay: ${error.message}` : 'relay: failed to start')
  process.exitCode = 1
}
