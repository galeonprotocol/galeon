import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/node.ts', 'src/serverless.ts'],
  format: ['esm'],
  dts: false,
  clean: true,
})
