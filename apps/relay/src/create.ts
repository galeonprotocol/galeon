// SPDX-License-Identifier: GPL-3.0-or-later
import { privateKeyToAccount } from 'viem/accounts'
import { createCallFilter } from './calls'
import { checkVault, connect, simulate } from './chain'
import { ClientLimits } from './clients'
import { type Config, ConfigError } from './config'
import { createFundedSender } from './funded-sender'
import { type Handler, createHandler } from './handler'
import { Limits } from './limits'
import { Relay } from './relay'
import { createSponsoredSender } from './sponsored-sender'
import { MemoryStore, RedisStore, type Store } from './store'

function createFilter(config: Config) {
  try {
    return createCallFilter(config.vault, config.abi, config.functions, config.maxDataBytes)
  } catch {
    throw new ConfigError('RELAY_FUNCTIONS', 'names a function or argument that the ABI lacks')
  }
}

function createStore({ store }: Config): Store {
  return store.kind === 'redis' ? new RedisStore(store.url, store.token) : new MemoryStore()
}

/** Keeps the entries of two vaults, chains or relay accounts apart in one database. */
function withPrefix(store: Store, prefix: string): Store {
  return {
    get: (key) => store.get(prefix + key),
    set: (key, ...rest) => store.set(prefix + key, ...rest),
    delete: (key) => store.delete(prefix + key),
    deleteIf: (key, value) => store.deleteIf(prefix + key, value),
    add: (key, ...rest) => store.add(prefix + key, ...rest),
  }
}

/** Throws a `ConfigError` for a bad setting. The network is first used by a request. */
export function createRelayHandler(
  config: Config,
  log?: (line: string) => void,
  restartMs = 5_000
): Handler {
  const { vault, maxGas, privateKey } = config
  const filter = createFilter(config)
  const client = connect(config.chain, config.rpcUrl)
  const owner = privateKeyToAccount(privateKey)
  const store = withPrefix(
    createStore(config),
    `relay:${config.chain.id}:${vault}:${owner.address}:`.toLowerCase()
  )
  const limits = new Limits(store, config)

  async function start(): Promise<Relay> {
    const sender =
      config.sender.kind === 'funded'
        ? createFundedSender(client, owner, vault)
        : await createSponsoredSender({ client, owner, vault, ...config.sender })
    await checkVault(client, vault)
    await sender.check()
    return new Relay({
      sender,
      store,
      limits,
      filter,
      simulate: (data) => simulate(client, { from: sender.address, to: vault, data, gas: maxGas }),
      maxGas,
      waitMs: config.waitMs,
    })
  }

  let started: Promise<Relay> | undefined
  return createHandler({
    ...config,
    clients: config.clients && new ClientLimits(config.clients),
    ...(log && { log }),
    relay: () => {
      started ??= start().catch((error: unknown) => {
        // Tried again after a pause, because requests aren't counted until the relay has started.
        setTimeout(() => (started = undefined), restartMs).unref()
        throw error
      })
      return started
    },
  })
}
