// SPDX-License-Identifier: GPL-3.0-or-later
// A folder whose files are always whole: each is written under another name, and renamed once the disk
// has it. Being killed halfway leaves the old file, or none.
import { mkdir, open, readFile, readdir, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'

const UNFINISHED = '.unfinished'

export class Disk {
  constructor(readonly folder: string) {}

  /** Makes the folder, and clears what an earlier run left half written. */
  async open(): Promise<void> {
    await mkdir(this.folder, { recursive: true })
    for (const name of await readdir(this.folder)) {
      if (name.endsWith(UNFINISHED)) await rm(this.path(name), { force: true })
    }
  }

  path(name: string): string {
    return join(this.folder, name)
  }

  read(name: string): Promise<Uint8Array> {
    return readFile(this.path(name))
  }

  async write(name: string, data: Uint8Array | string): Promise<void> {
    const draft = this.path(name + UNFINISHED)
    try {
      const file = await open(draft, 'w')
      try {
        await file.writeFile(data)
        await file.sync()
      } finally {
        await file.close()
      }
      await rename(draft, this.path(name))
    } catch (err) {
      // A full disk needs the space back.
      await rm(draft, { force: true }).catch(() => {})
      throw err
    }
  }

  /** Deletes the pieces that aren't in `keep`. Never a file that it didn't write itself. */
  async keepOnly(keep: ReadonlySet<string>): Promise<void> {
    for (const name of await readdir(this.folder)) {
      const ours = /^(tail-)?[0-9a-f]{64}\.bin$/.test(name)
      if (ours && !keep.has(name)) await rm(this.path(name), { force: true })
    }
  }
}
