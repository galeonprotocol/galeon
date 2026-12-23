// SPDX-License-Identifier: GPL-3.0-or-later
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { Abi, Address } from 'viem'

export interface LocalChain {
  readonly rpcUrl: string
  /** Bundler and paymaster at one address, as Pimlico serves them. */
  readonly bundlerUrl: string
  readonly target: Address
  readonly abi: Abi
  stop(): void
}

const folder = fileURLToPath(new URL('./local-chain/', import.meta.url))

export async function startLocalChain(): Promise<LocalChain> {
  if (!existsSync(`${folder}node_modules`))
    throw new Error('Run pnpm --dir apps/relay/test/local-chain install --ignore-scripts first')
  // Its own process, because it uses other versions of some packages.
  const child = spawn(process.execPath, ['start.mjs'], { cwd: folder, stdio: 'pipe' })
  let output = ''
  let errors = ''
  child.stderr.on('data', (chunk) => (errors += chunk))
  const ready = await new Promise<Omit<LocalChain, 'stop'>>((resolve, reject) => {
    child.stdout.on('data', (chunk) => {
      output += chunk
      const line = output.split('\n').find((l) => l.startsWith('{"rpcUrl"') && l.endsWith('}'))
      if (line) resolve(JSON.parse(line))
    })
    child.on('exit', () => reject(new Error(`The local chain stopped\n${errors.slice(0, 2000)}`)))
  })
  return { ...ready, stop: () => child.stdin.end() }
}
