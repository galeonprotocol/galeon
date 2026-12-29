# Vault ABI

`GaleonVault.json` is the JSON ABI of the first test vault, for the app and the relay. Test assets only: the
vault isn't audited.

The file is generated, so never edit it by hand. This command writes it together with the original in the
contract workspace, and only the designated contract author runs it:

```sh
pnpm --filter @galeon/protocol-contracts abi:export
```

CI runs `abi:check` on every pull request into `main` and every push to it. It fails if this copy is missing
or differs from the original by one byte.

```js
import abi from '@galeon/vault-abi/GaleonVault.json' with { type: 'json' }
```
