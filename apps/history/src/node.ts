// SPDX-License-Identifier: GPL-3.0-or-later
import { ConfigError, readConfig } from './config.js'
import { createHistoryServer } from './server.js'
import { Service } from './service.js'
import { httpTransport } from './vault.js'

try {
  const config = readConfig(process.env)
  const log = (line: string) => console.log(line)
  const service = new Service({ config, transport: httpTransport(config.rpcUrl), log })
  await service.open()
  const { server, stop } = createHistoryServer(service, config.chain, config.vault)
  // Stopping at any moment is safe. This lets downloads finish.
  process.once('SIGTERM', () => {
    service.stop()
    void stop(10_000).then(() => process.exit(0))
  })
  server.listen(config.port, () => {
    const address = server.address()
    const port = typeof address === 'object' && address ? address.port : config.port
    console.log(`history: listening on port ${port}`)
  })
  await service.run()
} catch (err) {
  console.error(err instanceof ConfigError ? `history: ${err.message}` : 'history: failed to start')
  process.exitCode = 1
}
