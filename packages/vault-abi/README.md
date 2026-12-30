# Vault ABI

Two JSON ABIs of the first test vault. Test assets only: the vault isn't audited.

| File                    | For whom                                 | What it has                                                                               |
| ----------------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------- |
| `GaleonVault.json`      | The app and the relay                    | Every operation, read, event and error that they need                                     |
| `GaleonVaultAdmin.json` | The settings admin and the upgrade admin | Only the calls that change settings, admins and code, with their reads, events and errors |

The app doesn't need the admin file.

The vault can be upgraded, and its upgrade admin could take all the money. `release()` gives the number of the
code that runs now, as that code gives it. An app that doesn't know that number should keep reading and offering
public returns, and wait with new deposits until it is updated.

## Changing settings and upgrading from a Safe

An admin can be a Safe. Load `GaleonVaultAdmin.json` in it as a custom ABI, **at the vault's own address, never
the address of its code**, which is what `implementation()` answers. The code by itself is no vault: there, every
one of these calls is refused with `UUPSUnauthorizedCallContext`, and the settings and admins read as zero.
`settingsMax` and `release` answer as usual there, so they don't show the mistake.

| To change                  | Who                 | Call                                                        | Then read                                         |
| -------------------------- | ------------------- | ----------------------------------------------------------- | ------------------------------------------------- |
| Total cap                  | Settings admin      | `setCap`                                                    | `cap`                                             |
| Largest deposit            | Settings admin      | `setMaxDeposit`                                             | `maxDeposit`                                      |
| Approvals publisher        | Settings admin      | `setApprovalsPublisher`. Zero removes it                    | `approvalsPublisher`                              |
| Approvals encryption key   | Settings admin      | `setApprovalsEncryptionKey`                                 | `approvalsEncryptionKey`                          |
| Settings admin             | Settings admin, new | `nameSettingsAdmin`, then the new one `acceptSettingsAdmin` | `pendingSettingsAdmin`, then `settingsAdmin`      |
| Upgrade admin              | Upgrade admin, new  | `nameUpgradeAdmin`, then the new one `acceptUpgradeAdmin`   | `pendingUpgradeAdmin`, then `upgradeAdmin`        |
| Code                       | Upgrade admin       | `upgradeToAndCall`                                          | `implementation` and `release`                    |
| No more upgrades, for good | Upgrade admin       | `giveUpUpgrades`                                            | `upgradeAdmin` and `pendingUpgradeAdmin` are zero |

- Amounts are in the smallest unit of USDC, so 1 USDC is `1000000`. Neither can be above `settingsMax`.
- `upgradeToAndCall` takes the address of the new code, and a call to it that runs in the same transaction. Without
  one, `data` is `0x`. Send no ether with it. It counts at once, without a wait.
- `giveUpUpgrades` can't be undone.
- A Safe that only changes its own signers keeps its address, so the vault needs no handover.
- The [contracts README](../protocol-contracts/README.md) has the rules of each setting, and what a person has to
  check before an upgrade.

## Where the files come from

Both files are generated, so never edit them by hand. This command writes them together with their originals in
the contract workspace, and only the designated contract author runs it:

```sh
pnpm --filter @galeon/protocol-contracts abi:export
```

CI runs `abi:check` on every pull request into `main` and every push to it. It fails if a file is missing here
or differs from its original by one byte, or if an original isn't what the compiler says.

```js
import abi from '@galeon/vault-abi/GaleonVault.json' with { type: 'json' }
```
