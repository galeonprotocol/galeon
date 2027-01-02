import { defineConfig } from 'tsup'

// Everything in one folder, so that running it needs Node and no packages.
export default defineConfig({
  entry: ['src/node.ts'],
  format: ['esm'],
  target: 'node26',
  dts: false,
  clean: true,
  noExternal: [/.*/],
})
