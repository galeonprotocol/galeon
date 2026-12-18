// SPDX-License-Identifier: GPL-3.0-or-later
// Node worker for the benchmark: relays requests to the same handler browser workers use.
import { parentPort } from 'node:worker_threads'
import { type OpenRequest, answerOpen } from '../src/open-worker.js'

parentPort?.on('message', (req: OpenRequest) => {
  void answerOpen(req).then((r) => parentPort?.postMessage(r))
})
