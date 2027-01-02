// SPDX-License-Identifier: GPL-3.0-or-later
// As much of IndexedDB as the app uses, for tests outside a browser. A transaction keeps all or
// nothing, and ends as soon as nobody asks it for more. The browser test uses the real one.
type Records = Map<number, unknown>
type Trouble = 'blocked' | 'full' | 'silent'

class Request {
  result: unknown
  error: unknown = null
  onsuccess: (() => void) | null = null
  onerror: (() => void) | null = null
  onupgradeneeded: (() => void) | null = null
}
const task = () => new Promise<void>((done) => setTimeout(done, 0))

export class IndexedDbDouble {
  /** What each database holds, by name. */
  readonly kept = new Map<string, Records>()
  trouble: Trouble | undefined

  async databases() {
    return [...this.kept.keys()].map((name) => ({ name, version: 1 }))
  }

  deleteDatabase(name: string): void {
    this.kept.delete(name)
  }

  open(name: string): Request {
    if (this.trouble === 'blocked') throw new DOMException('blocked', 'SecurityError')
    const request = new Request()
    void task().then(() => {
      if (this.trouble === 'silent') return
      request.result = {
        createObjectStore: () => this.kept.set(name, new Map()),
        transaction: (_: string, mode: string) => this.#transaction(name, mode),
        close: () => {},
      }
      if (!this.kept.has(name)) request.onupgradeneeded?.()
      request.onsuccess?.()
    })
    return request
  }

  #transaction(name: string, mode: string) {
    const records: Records = new Map(this.kept.get(name))
    const waiting: [Request, () => unknown][] = []
    let over = false
    const transaction = {
      error: null as unknown,
      oncomplete: null as (() => void) | null,
      onabort: null as (() => void) | null,
      onerror: null as (() => void) | null,
      abort: () => {
        over = true
        transaction.onabort?.()
      },
      objectStore: () => store,
    }
    const ask = (work: () => unknown): Request => {
      if (over) throw new DOMException('over', 'TransactionInactiveError')
      const request = new Request()
      waiting.push([request, work])
      return request
    }
    const write = (work: () => unknown) => {
      if (mode !== 'readwrite') throw new DOMException('read only', 'ReadOnlyError')
      return ask(work)
    }
    const keys = () => [...records.keys()].sort((a, b) => a - b)
    const store = {
      getAllKeys: () => ask(keys),
      getAll: () => ask(() => keys().map((key) => structuredClone(records.get(key)))),
      get: (key: number) => ask(() => structuredClone(records.get(key))),
      clear: () => write(() => records.clear()),
      put: (value: { from: number }) => {
        const copy = structuredClone(value)
        return write(() => void records.set(copy.from, copy))
      },
    }
    const run = async () => {
      await task()
      for (let next = waiting.shift(); next && !over; next = waiting.shift()) {
        const [request, work] = next
        request.result = work()
        request.onsuccess?.()
        await task()
      }
      if (over) return
      over = true
      if (mode === 'readwrite' && this.trouble === 'full') {
        transaction.error = new DOMException('full', 'QuotaExceededError')
        return transaction.onabort?.()
      }
      if (mode === 'readwrite') this.kept.set(name, records)
      transaction.oncomplete?.()
    }
    void run()
    return transaction
  }
}
