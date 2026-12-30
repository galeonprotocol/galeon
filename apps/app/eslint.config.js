import nodeConfig from '@galeon/eslint-config/node'

/** @type {import('eslint').Linter.Config[]} */
export default [{ ignores: ['public/**', 'hosting/**'] }, ...nodeConfig]
