# @galeon/eslint-config

The ESLint rules shared by the apps and packages in this repository. It is a private workspace package and isn't published to npm.

| Import                       | Rules                                                  | Used by                                                           |
| ---------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------- |
| `@galeon/eslint-config/base` | ESLint and TypeScript recommended rules, plus Prettier | The other two                                                     |
| `@galeon/eslint-config/node` | `base`, with Node globals and `console` allowed        | `app`, `circuits`, `prover`, `relay`, `stealth` and `wallet-core` |
| `@galeon/eslint-config/next` | `base`, with browser globals and the Next.js rules     | `site`                                                            |

`base` also rejects `any` and unused variables, except names that start with `_`, and requires `import type` for types. The root `eslint.config.js`, which the pre-commit hook uses, combines `node` and `next`.

## Use

Add `"@galeon/eslint-config": "workspace:*"` to the package's `devDependencies`, then create its `eslint.config.js`:

```js
import nodeConfig from '@galeon/eslint-config/node'

export default [...nodeConfig]
```

There is nothing to build. After changing a rule, lint the packages that use it, for example:

```bash
pnpm --filter @galeon/wallet-core lint
pnpm --filter @galeon/site lint
```

It is built on [ESLint](https://eslint.org), [typescript-eslint](https://typescript-eslint.io), [Prettier](https://prettier.io) and the [Next.js ESLint plugin](https://nextjs.org/docs/app/api-reference/config/eslint).

## License

[MIT](../../LICENSES/MIT.txt).
