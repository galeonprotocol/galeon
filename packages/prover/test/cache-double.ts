// SPDX-License-Identifier: GPL-3.0-or-later
// Cache Storage in memory, because Node has none. The run in Chrome uses the real one.

type Step = 'open' | 'match' | 'put' | 'delete' | 'keys'

export class CacheDouble {
  readonly entries = new Map<string, Uint8Array>()
  readonly calls: Step[] = []
  /** What happens instead of a step: an error, or no answer at all. */
  readonly trouble: Partial<Record<Step, 'fails' | 'hangs'>> = {}

  readonly storage = {
    open: async (name: string) => {
      if (name !== 'galeon-circuit-files') throw new Error(`another cache: ${name}`)
      await this.step('open')
      return this.cache
    },
  } as unknown as CacheStorage

  private readonly cache = {
    match: async (name: string) => {
      await this.step('match')
      const bytes = this.entries.get(name)
      return bytes && new Response(bytes.slice())
    },
    put: async (name: string, reply: Response) => {
      const bytes = new Uint8Array(await reply.arrayBuffer())
      await this.step('put')
      this.entries.set(name, bytes)
    },
    delete: async (name: string) => {
      await this.step('delete')
      return this.entries.delete(name)
    },
    keys: async () => {
      await this.step('keys')
      return [...this.entries.keys()].map((url) => ({ url }))
    },
  }

  private async step(step: Step): Promise<void> {
    this.calls.push(step)
    if (this.trouble[step] === 'hangs') await new Promise(() => {})
    if (this.trouble[step] === 'fails') throw new DOMException('no', 'QuotaExceededError')
  }
}
