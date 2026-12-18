// SPDX-License-Identifier: GPL-3.0-or-later
// Browser worker that opens envelopes. Start it with `new Worker(url, { type: 'module' })`.
import { type OpenRequest, type OpenResponse, answerOpen } from './open-worker.js'

interface Scope {
  onmessage: ((event: { readonly data: OpenRequest }) => void) | null
  postMessage(message: OpenResponse): void
}

const scope = globalThis as unknown as Scope
scope.onmessage = ({ data }) => {
  void answerOpen(data).then((r) => scope.postMessage(r))
}
