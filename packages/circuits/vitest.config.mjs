import { defineConfig } from 'vitest/config'

// The files share .work/, and snarkjs already uses every core.
export default defineConfig({
  test: { fileParallelism: false, testTimeout: 600_000, hookTimeout: 600_000 },
})
