# Deploy to Base Sepolia

**A deployment is only for test money.** Nothing here is audited, whoever made the test proof keys could forge a
withdrawal, and the upgrade admin can replace the code and take everything. Never send real money to the vault.

This route deploys to Base Sepolia, chain 84532, and to no other public network. It needs Node 26 and Foundry
1.11.0. Do the steps in order.

## 1. Prepare

1. **Safe.** It becomes both admins, so it must exist on Base Sepolia. Read its owners from the chain and compare them:
   `cast call <Safe> "getOwners()(address[])" --rpc-url https://sepolia.base.org`
2. **Deployer.** A new account that does nothing else. `cast wallet new <folder> <name>` asks for a password and
   writes an encrypted keystore. In `~/.foundry/keystores`, `--account <name>` finds it. Send it test ETH.
3. **Settings.** In `settings.base-sepolia.json`, replace every `null`. The command names what belongs in each one,
   and refuses to run before that. Copy the addresses with their upper and lower case letters. Have someone else
   compare every line. Put the same values in `settings.test.mjs`, which pins them, then commit both. The secret scan
   takes the token and the approvals encryption key for secrets. Both are public, so add the lines that it names to
   `.gitleaksignore`, and nothing else.
4. **Bundle.** From the workspace, with nothing uncommitted: `pnpm local:export <new folder>`. Do it again in a fresh
   clone of the same commit and compare the two `contracts.json`. They must be the same, byte for byte.

Run the rest from the bundle. Keep that folder: the record of the deployment goes into `deployments/` inside it.

## 2. Rehearse

Start a copy in one terminal, and rehearse in another:

```sh
anvil --fork-url https://sepolia.base.org
node rehearse.mjs
```

It deploys, checks, changes a setting, upgrades twice and checks again, with its own throwaway deployer. It ends
with "The rehearsal passed". `node rehearse.mjs --only-deploy` stops after the deployment, for a copy with a vault to
test against. For another run, restart anvil and move `rehearsal/` and `deployments/` away.

The rehearsal doesn't type or sign as you will. So also do steps 3 and 4 once on the copy, with your own settings
and keystore: add `--copy` to each command, set `BASE_SEPOLIA_RPC_URL` to `http://127.0.0.1:8545`, and give the
deployer ETH there with `cast rpc anvil_setBalance <deployer> 0xde0b6b3a7640000`. `--copy` only accepts anvil on
127.0.0.1 and skips no check. Its record has another name.

## 3. Simulate

```sh
read -rs BASE_SEPOLIA_RPC_URL && export BASE_SEPOLIA_RPC_URL
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json
```

The first line reads the address of the node without showing it, so a key in it doesn't end up in the history of
the shell. The public one is `https://sepolia.base.org`. The second line sends nothing. It shows the commit, every
setting, the planned addresses, the highest price and what it can cost. Compare them with the file.

## 4. Deploy

```sh
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --send --account <name>
```

It simulates again, and asks you to type the address of the planned vault. Then `cast` asks for the password of the
keystore, once for each of the seven transactions. Never put the password in a file, a variable or the command.

The record is `deployments/base-sepolia-v1.json`. It exists before the first transaction, and gets the hash of each
one before it is sent. At the end it says `"status": "finished"`.

### If it stops

**Run the same command again, from the same folder.** It finds out what is on the chain, waits for what is on its
way, and continues with the next contract. Each transaction has a fixed nonce, so none can count twice. Don't
use the deployer for anything else until it is finished.

| Message                                                    | What to do                                                                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| No receipt yet, may not have been sent, the node is behind | Wait a minute and run it again                                                                                                                       |
| cast did not sign                                          | Wrong password or keystore. Run it again                                                                                                             |
| does not have enough ETH                                   | Send test ETH to the deployer and run it again                                                                                                       |
| started with another commit or setting                     | Use the bundle and settings it was started with                                                                                                      |
| can't continue, or the transaction failed                  | Stop. If `attempts` in the record has no `vault`, no vault exists: keep the record under another name, and start again. If it has one, see below     |
| the vault exists, but a check failed                       | Don't use the vault. Run it again to repeat the checks. If they fail again, keep the record and ask for a review                                     |
| already deployed, already made a vault of this version     | There is a vault. Find its record. Never deploy the same `version` twice, also not after a failure or with another deployer, which this can't notice |

A `version` counts as used once the transaction of its vault is signed.

## 5. Check

```sh
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --check
```

It compares all code, code hashes, transactions, settings, admins and the token with the build and the record, and asks
each verifier about a real proof and a changed one. While the network could still undo the deployment, it says "Not
final yet". Run it again later, until it says "The deployment is final". Only then share the vault. Commit the record,
which has public values only. The secret scan names the same two values there.

Anyone with the bundle and the record can check it, with `--record <file>`. After an admin has changed a
setting, the check names it. To accept the new value, add it: `--now cap=5000000000`, once for each setting.

## Admin calls from the Safe

Make a transaction in the Safe with the vault as `to`, a value of 0, and the data from `cast`, for example:

```sh
cast calldata "setCap(uint256)" 5000000000
cast call <vault> "setCap(uint256)" 5000000000 --from <Safe>  # with ETH_RPC_URL set: simulates it
```

Every signer makes the data on their own computer and compares it with what the Safe shows.

## Rehearse an upgrade

The bundle has two releases for this, 2 and 3. They change nothing but the release number. A vault that has run them
needs a higher number for its next real release.

1. Simulate, and then create the new code. It has no power by itself:

   ```sh
   node upgrade.mjs --network base-sepolia --settings settings.base-sepolia.json --release 2
   node upgrade.mjs --network base-sepolia --settings settings.base-sepolia.json --release 2 --send --account <name>
   ```

2. It compares the new code with the build, simulates the upgrade by the Safe, and shows `to`, `value` and `data`.
   Make that transaction in the Safe. Every signer runs the first command and compares the three lines.
3. Run `--check` again. It must say `release 2`.
4. Do the same with `--release 3`. The second upgrade shows that the code of the first can still be upgraded.

If it stops, run the same command again. Add `--now` as in the check if a setting has changed. On a copy, where no
Safe can sign, anvil sends the call:

```sh
cast rpc anvil_impersonateAccount <Safe>
cast rpc anvil_setBalance <Safe> 0xde0b6b3a7640000
cast send <vault> <data> --unlocked --from <Safe>
```
