// SPDX-License-Identifier: GPL-3.0-or-later
// Apart from vite.config.ts, which needs the browser prover. These tests don't.
import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { testTimeout: 120_000 } })
