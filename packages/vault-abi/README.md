# @galeon/vault-abi

What the first test vault can be asked, and what it answers: its functions, events and errors, as the contract's build exports them. The app encodes with it, and the relay's settings come from it.

> **Provisional.** This is a copy of the export in [galeonprotocol/galeon#111](https://github.com/galeonprotocol/galeon/pull/111), which isn't merged, audited or deployed. The contract can still change.

|         |                                                                    |
| ------- | ------------------------------------------------------------------ |
| Commit  | `13ee73b`                                                          |
| SHA-256 | `819b23ded9218ada57f05b526ad138a3f013cb0ea335f701bd656180fc46ade9` |

## Replace it

Put the new export in place of [`GaleonVault.json`](GaleonVault.json), byte for byte, and write its commit and hash above. Then run the app's tests:

```bash
pnpm --filter @galeon/app test:coverage
```

They fail if the hash is another one, if the ABI has an event or an error that the app doesn't know, or if a function the app calls has changed. `apps/app/src/chain/galeon-vault.ts` is the only code that knows the contract's names.

## The relay's settings

- `RELAY_VAULT_ABI` is `GaleonVault.json` on one line.
- `RELAY_FUNCTIONS` is [`relay-functions.json`](relay-functions.json) on one line.

A withdrawal and a public return share the kind `nullifier`, so the relay pays for one of them for each note. A registration has the kind `key`, by its owner. Deposits and approvals aren't there, because the vault takes them only from their own accounts.

The limits in that file are placeholders, like those in the relay's `.env.example`. Set them once the vault's gas is measured.
