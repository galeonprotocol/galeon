// SPDX-License-Identifier: GPL-3.0-or-later
import { arkworks, snarkjs } from '../src/engines.js'
import type { ProvingWorker } from '../src/index.js'
import type { EngineName, ProveMessage, ProveReply } from '../src/protocol.js'
import { ProvingSession } from '../src/session.js'
import { rust } from './files.js'

const engines = { arkworks: arkworks(rust), snarkjs }
type Answer = (message: ProveMessage) => Promise<ProveReply | undefined>

/** A worker on this thread that runs the real session. `intercept` can act before it. */
export function local(intercept?: Answer) {
  const used: EngineName[] = []
  const stopped: ProvingWorker[] = []
  const workers: ProvingWorker[] = []
  const createWorker = () => {
    const session = new ProvingSession(async ({ engine }) => engines[engine])
    let live = true
    const worker: ProvingWorker = {
      onmessage: null,
      onerror: null,
      terminate: () => {
        live = false
        stopped.push(worker)
      },
      postMessage: (message) => {
        used.push(message.engine)
        void (async () => {
          const data =
            (await intercept?.(message)) ??
            (await session.answer(message, (data) => {
              if (live) worker.onmessage?.({ data } as MessageEvent<ProveReply>)
            }))
          if (live) worker.onmessage?.({ data } as MessageEvent<ProveReply>)
        })()
      },
    }
    workers.push(worker)
    return worker
  }
  return { createWorker, used, workers, stopped }
}
