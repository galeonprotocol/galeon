// SPDX-License-Identifier: GPL-3.0-or-later
import { ConfigError, readConfig } from './config'
import { createRelayHandler } from './create'
import { createNodeServer } from './node-server'

try {
  const port = Number(process.env.PORT ?? 8787)
  const config = readConfig(process.env)
  const { server, stop } = createNodeServer(createRelayHandler(config), config.clients?.header)
  // Below the 120 seconds that the README asks the host to give.
  process.once('SIGTERM', () => void stop(110_000).then(() => process.exit(0)))
  server.listen(port, () => console.log(`relay: listening on port ${port}`))
} catch (error) {
  console.error(error instanceof ConfigError ? `relay: ${error.message}` : 'relay: failed to start')
  process.exitCode = 1
}
