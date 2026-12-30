// SPDX-License-Identifier: GPL-3.0-or-later
// Apart from vite.config.ts, which builds the app. Only published-build.test.ts loads that one, so
// it needs the browser prover.
import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { testTimeout: 120_000 } })
