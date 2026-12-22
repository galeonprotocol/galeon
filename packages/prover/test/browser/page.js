// SPDX-License-Identifier: GPL-3.0-or-later
import { createProver } from '@galeon/prover'

globalThis.prove = async ({ options, circuit, input, times }) => {
  const prover = createProver(options)
  const ms = []
  let result
  for (let i = 0; i < times; i++) {
    const start = performance.now()
    result = await prover.prove(circuit, input)
    ms.push(Math.round(performance.now() - start))
  }
  prover.close()
  return { ...result, engine: prover.engine, ms }
}
