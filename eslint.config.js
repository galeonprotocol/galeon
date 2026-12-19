import nextConfig from '@galeon/eslint-config/next'
import nodeConfig from '@galeon/eslint-config/node'

/** @type {import('eslint').Linter.Config[]} */
export default [
  // Global ignores
  {
    ignores: [
      'packages/0xbow/**',
      '**/node_modules/**',
      '**/dist/**',
      '**/build/**',
      '**/.next/**',
      '**/coverage/**',
      '**/artifacts/**',
      '**/cache/**',
    ],
  },

  // Next.js app
  ...nextConfig.map((config) => ({
    ...config,
    files: ['apps/site/**/*.{ts,tsx,js,jsx}'],
  })),

  // Node.js packages
  ...nodeConfig.map((config) => ({
    ...config,
    files: [
      'packages/stealth/**/*.{ts,js}',
      'packages/wallet-core/**/*.{ts,js}',
      'packages/eslint-config/**/*.js',
    ],
  })),

  // Allow expect() expressions in test files
  {
    files: ['**/test/**/*.ts', '**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-unused-expressions': 'off',
    },
  },
]
