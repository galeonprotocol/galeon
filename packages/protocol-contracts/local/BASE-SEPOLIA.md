# Deploy to Base Sepolia

**A deployment is only for test money.** Nothing here is audited, whoever made the test proof keys could forge a
withdrawal, and the upgrade admin can replace the code and take everything. Never send real money to the vault.

This route deploys to Base Sepolia, chain 84532, and to no other public network. One account does it all:
`0x1bAc61ec234B54EBAF7C293894cc2232da5E284F` deploys the vault, and is its settings admin and its upgrade admin.
Only steps 3 and 7 need its key, so its owner does them.

The commands are for the Terminal of macOS. Copy them one at a time, in order, and read what each one says before the
next. Where a value stands in `<angle brackets>`, put your own.

## 1. Tools

| Tool     | Version         | Install                                                              |
| -------- | --------------- | -------------------------------------------------------------------- |
| Node     | 26              | From nodejs.org                                                      |
| pnpm     | 12.30.1         | `npm install --global pnpm@12.30.1`                                  |
| Foundry  | 1.11.0          | Foundryup, from getfoundry.sh, and then `foundryup --install 1.11.0` |
| Gitleaks | 8.30.1 or newer | `brew install gitleaks`. Only to commit the record                   |

```sh
node --version
pnpm --version
forge --version
cast --version
anvil --version
```

## 2. Code and bundle

Ask the contract author for the full commit, and deploy no other:

```sh
cd "$HOME"
git clone --no-recurse-submodules https://github.com/galeonprotocol/galeon.git galeon-deploy
cd galeon-deploy
git switch --detach <commit>
git rev-parse HEAD
pnpm install --frozen-lockfile
```

The bundle has everything that the next steps need. It must be a new folder:

```sh
pnpm --filter @galeon/protocol-contracts local:export "$HOME/galeon-bundle"
shasum -a 256 "$HOME/galeon-bundle/contracts.json"
cp -R "$HOME/galeon-bundle" "$HOME/galeon-rehearsal"
```

Someone else does the same with the same commit, and gets the same hash. The second folder is for the rehearsal. **Keep
`galeon-bundle`:** the record of the deployment goes into `deployments/` inside it.

Read `settings.base-sepolia.json` in it. Nothing there needs a change, and the commands refuse the file if it has one.
**Never skip the comparison with someone else's hash:** it is what shows that the code really is that of the commit.

## 3. Keystore

This puts the key of the deployer into an encrypted file, `~/.foundry/keystores/galeon-deployer`:

```sh
mkdir -p "$HOME/.foundry/keystores"
cast wallet import galeon-deployer --interactive
```

It asks for the private key and for a new password, and shows neither. Never write the key or the password into a
command, a file or a variable. Then empty the clipboard, and see whether it is the right key:

```sh
pbcopy < /dev/null
cast wallet address --account galeon-deployer
```

It asks for the password, and must print `0x1bAc61ec234B54EBAF7C293894cc2232da5E284F`.

**Why the scripts take no key from the environment:** every program that starts from the same terminal can read a
variable, and a key set there often stays in the history of the shell or in a `.env` file. The keystore is encrypted, and
only `cast` opens it.

**The password is asked for once per transaction,** so seven times for the deployment. `cast` 1.11.0 can't ask once for
several. It could read the password from a file, a variable or the command, and none of those is safe. It can also
use Touch ID instead of the password, which hasn't been tried with these scripts.

**A hardware wallet can't be the deployer here.** The scripts only sign with a keystore. It can be an owner of a Safe that
takes over the roles later.

## 4. Test ETH

```sh
cast balance 0x1bAc61ec234B54EBAF7C293894cc2232da5E284F --ether --rpc-url https://sepolia.base.org
```

**Have at least 0.01 ETH of Base Sepolia there.** If there is less, send some from a faucet for Base Sepolia.

| Where                               | The script asks for | Why                                                         |
| ----------------------------------- | ------------------- | ----------------------------------------------------------- |
| Base Sepolia, at 0.006 gwei per gas | About 0.0006 ETH    | Three times the base price, all gas limits and a fifth more |
| A copy on your computer, in step 5  | About 0.035 ETH     | Anvil adds a tip of 1 gwei, which the real network doesn't  |

So the larger number in the rehearsal says nothing about the real cost. The deployment itself costs about 0.0001 ETH, and
the rest is for upgrades, changes of settings and higher prices. If gas is dearer that day, the script says how much it
needs.

## 5. Rehearse on a copy

Everything in this step stays on your computer. A throwaway account takes the place of the deployer, so the real key isn't
used. Start a copy of Base Sepolia in a terminal of its own, and leave it open:

```sh
anvil --fork-url https://sepolia.base.org
```

It must end with "Listening on 127.0.0.1:8545". If it says "Address already in use", another copy is running there. The
next commands would then change that one, so stop it first.

In a second terminal, make the throwaway account and give it 1 ETH on the copy:

```sh
cd "$HOME/galeon-rehearsal"
export BASE_SEPOLIA_RPC_URL=http://127.0.0.1:8545
cast wallet new galeon-rehearsal
STAND_IN=$(cast wallet address --account galeon-rehearsal)
cast rpc anvil_setBalance "$STAND_IN" 0xde0b6b3a7640000 --rpc-url "$BASE_SEPOLIA_RPC_URL"
```

Simulate, deploy and check. The second command asks for the planned address, and then seven times for the password:

```sh
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN"
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN" --send --account galeon-rehearsal
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN" --check
```

Change a setting. Without `--now` the last command would say that the cap is wrong:

```sh
VAULT=$(node -p "require('./deployments/copy-of-base-sepolia-v1.json').addresses.vault")
cast send "$VAULT" "setCap(uint256)" 5000000000 --chain 84532 --account galeon-rehearsal --rpc-url "$BASE_SEPOLIA_RPC_URL"
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN" --check --now cap=5000000000
```

Upgrade to release 2. The first command asks for the planned address of the new code, and at the end says "The new code is at"
and the address that it has checked. Put that one in the second command. Then do the same four commands with `--release 3`:

```sh
node upgrade.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN" --now cap=5000000000 --release 2 --send --account galeon-rehearsal
CODE=<address of the new code>
cast send "$VAULT" "upgradeToAndCall(address,bytes)" "$CODE" 0x --chain 84532 --account galeon-rehearsal --rpc-url "$BASE_SEPOLIA_RPC_URL"
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN" --check --now cap=5000000000
```

Make the block of the deployment final on the copy, and check again. It must say "release 3" and "The deployment is final":

```sh
cast rpc anvil_mine 0x80 --rpc-url "$BASE_SEPOLIA_RPC_URL"
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --copy --stand-in "$STAND_IN" --check --now cap=5000000000
```

`--copy` only accepts anvil on 127.0.0.1 and skips no check, and `--stand-in` only works with it. Close both terminals
at the end, so that nothing of the copy is left in the next step.

**To rehearse again,** restart anvil and move only the record of the copy away. Then repeat the commands of the second
terminal, without `cast wallet new`:

```sh
mv "$HOME/galeon-rehearsal/deployments/copy-of-base-sepolia-v1.json" "$HOME/galeon-rehearsal/earlier-copy.json"
```

**Never move, change or delete `base-sepolia-v1.json` in `galeon-bundle`,** except where the table in "If it stops" says to
keep it under another name. It is the record of the real deployment, and the script needs it to continue.

**Without typing:** in another copy of the bundle, `node rehearse.mjs` does the whole route by itself, with an account of its
own, and also hands both roles over. It ends with "The rehearsal passed". With `--only-deploy` it stops after the
deployment, for a copy with a vault to test against.

## 6. Simulate

In a new terminal. This sends nothing:

```sh
cd "$HOME/galeon-bundle"
export BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
cast chain-id --rpc-url "$BASE_SEPOLIA_RPC_URL"
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json
```

The third command must print `84532`. The last one shows who gets which power, the amounts, the cost, the commit and the
planned address of the vault. Compare each line with the settings, and the commit with the one of step 2.

For a node whose address has a key in it, use `read -rs BASE_SEPOLIA_RPC_URL && export BASE_SEPOLIA_RPC_URL` instead of the
second line, and paste the address. It isn't shown, and doesn't end up in the history. The scripts hide the key in
their messages, but `cast` gets the address as an argument, so other programs on the computer can see the key, and an error
may show it. **Use the public address for every `cast` command.** Here, skip the third line: the script checks the chain
itself.

## 7. Deploy

```sh
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --send --account galeon-deployer
```

It simulates again, shows the same screen and asks for the address of the planned vault. After you type it, `cast` asks for
the password for each of the seven transactions. At the end it says "Deployed and checked".

The record is `deployments/base-sepolia-v1.json`. It exists before the first transaction, and gets the hash of each one
before it is sent.

## 8. Check

```sh
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --check
```

It compares all code, code hashes, transactions, settings, admins and the token with the build and the record, and asks
each verifier about a real proof and a changed one. At first it says "Not final yet", because the network could still
undo the block.

**Run it again after about 20 minutes, until it says "The deployment is final".**

**Then run it once more through a second provider, before you share the address.** One node could have a copy of the
network, or give wrong answers. This one is public and needs no key:

```sh
BASE_SEPOLIA_RPC_URL=https://base-sepolia-rpc.publicnode.com node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --check
```

It must also say "The deployment is final", with the same vault. If it doesn't, wait a few minutes and run it again. If it
still doesn't, share nothing and ask the contract author.

Anyone with the bundle and the record can run this, with `--record <file>`. It needs no key.

## 9. Publish the source

This is optional, and hasn't been tried with this vault. Sourcify takes the source without an account or a key. Whatever it answers, the vault is the one that
step 8 has checked. Run it in the clone, where the source is:

```sh
VAULT=$(node -p "require('./deployments/base-sepolia-v1.json').addresses.vault")
CODE=$(node -p "require('./deployments/base-sepolia-v1.json').addresses.vaultCode")
cd "$HOME/galeon-deploy/packages/protocol-contracts"
forge verify-contract --chain 84532 --verifier sourcify "$CODE" src/UpgradeableGaleonVault.sol:UpgradeableGaleonVault
forge verify-contract --chain 84532 --verifier sourcify "$VAULT" node_modules/@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol:ERC1967Proxy
```

The two hash contracts and the three verifiers are generated, so they have no source file here to publish. Their code is in
`generated/`.

## 10. Commit the record

The record has public values only. The secret scan takes the token and the approvals encryption key in it for secrets, so
name those three lines, and nothing else:

```sh
cd "$HOME/galeon-deploy"
git switch --create chore/record-base-sepolia
mkdir -p packages/protocol-contracts/deployments
cp "$HOME/galeon-bundle/deployments/base-sepolia-v1.json" packages/protocol-contracts/deployments/
echo "packages/protocol-contracts/deployments/base-sepolia-v1.json:generic-api-key:15" >> .gitleaksignore
echo "packages/protocol-contracts/deployments/base-sepolia-v1.json:generic-api-key:26" >> .gitleaksignore
echo "packages/protocol-contracts/deployments/base-sepolia-v1.json:generic-api-key:38" >> .gitleaksignore
git add .gitleaksignore packages/protocol-contracts/deployments/base-sepolia-v1.json
git commit -s -m "chore(contracts): record the vault on Base Sepolia"
```

If the scan names another line, stop and look at what is there. Then open a pull request with this commit, at once: the
script notices an earlier vault of the same deployer, and not one of another deployer.

## If it stops

**Run the same command again, from the same folder.** It finds out what is on the chain, waits for what is on its way, and
continues with the next contract. Each transaction has a fixed nonce, so none can count twice. Don't use the deployer
for anything else until it is finished. If the terminal was closed, first repeat the first two lines of step 6.

**If a transaction gets stuck,** wait a few minutes and run the same command again. A script waits for the transaction that
it sent, or sends the step again with the same nonce. Send nothing by hand from the deployer's account until it is done, also
no cancellation or faster copy from a wallet. That would use the nonce, and then this deployment can't continue.

**Continue on the same day.** To compare the contracts that exist already, the script reads the block they came in, and
some nodes drop old blocks. If a node says that it doesn't have that state, use another one.

| Message                                                    | What to do                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No receipt yet, may not have been sent, the node is behind | Wait a minute and run it again                                                                                                                                                                                                                                                                                  |
| No receipt yet, for more than an hour                      | Look up the deployer in an explorer. If another transaction has the nonce in the message, stop: this one can never arrive. For a deployment, go on as in "can't continue" below. For an upgrade, run it again once that other transaction is final. It then creates the code at a new address                   |
| this node is anvil                                         | The address leads to a copy, not to Base Sepolia. Use the one of step 6                                                                                                                                                                                                                                         |
| the settings file is not the one of the commit             | Use the file that came with the bundle, without changes                                                                                                                                                                                                                                                         |
| compiled with other settings                               | From the export. Look for a `.env` file in `packages/protocol-contracts` or settings in `~/.foundry/foundry.toml`, and export again without them                                                                                                                                                                |
| the block of the deployment was replaced                   | Don't share the vault. Look up its transaction in an explorer. Keep the record, also if the transaction is in another block now, and ask the contract author. Don't deploy again                                                                                                                                |
| cast did not sign                                          | Wrong password or keystore. Run it again                                                                                                                                                                                                                                                                        |
| the keystore is of another account                         | The key isn't the one of the deployer. Go back to step 3                                                                                                                                                                                                                                                        |
| does not have enough ETH                                   | Send test ETH to the deployer and run it again                                                                                                                                                                                                                                                                  |
| the deployer has code                                      | The account lets a contract act in its name (EIP-7702). Take that back in its wallet first                                                                                                                                                                                                                      |
| started with another commit, bundle or setting             | Use the same folder, with the bundle and settings it was started with                                                                                                                                                                                                                                           |
| can't continue, or the transaction failed                  | For an upgrade, keep the record and run it again once the failed transaction is final. For a deployment, stop. If `attempts` in the record has no `vault`, no vault exists: keep the record under another name, and start again. If it has one, keep the record, don't deploy again and ask the contract author |
| the vault exists, but a check failed                       | Don't use the vault. Run it again to repeat the checks. If they fail again, keep the record and ask the contract author                                                                                                                                                                                         |
| already deployed, already made a vault of this version     | There is a vault. Find its record. Never deploy the same `version` twice, also not after a failure or with another deployer, which this can't notice                                                                                                                                                            |

A `version` counts as used once the transaction of its vault is signed.

## Which bundle to use

| Step                                         | Bundle                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------ |
| Deploy, until it says "Deployed and checked" | The one it was started with. Another commit or `contracts.json` is refused     |
| Check, change a setting, upgrade, hand over  | That one, or a newer one with the same contracts and settings, with the record |

To go on with a newer bundle, export it into `galeon-bundle-new` as in step 2, and copy the finished record once:

```sh
mkdir "$HOME/galeon-bundle-new/deployments"
cp "$HOME/galeon-bundle/deployments/base-sepolia-v1.json" "$HOME/galeon-bundle-new/deployments/"
```

**From then on use only the new folder,** also in the commands below, because only its record gets the later upgrades. The
check then says "The record names another commit", which is right: it compares the vault with the build of the newer bundle.

**A newer bundle must keep the build of every release that the vault has run,** also of a rehearsal release. The check
compares each one, and refuses a record with a release that the bundle doesn't have.

## Later: before each change

The deployer's key signs all of these, with the same keystore. In a new terminal:

```sh
cd "$HOME/galeon-bundle"
export BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
DEPLOYER=0x1bAc61ec234B54EBAF7C293894cc2232da5E284F
VAULT=$(node -p "require('./deployments/base-sepolia-v1.json').addresses.vault")
cast chain-id --rpc-url "$BASE_SEPOLIA_RPC_URL"
echo "$VAULT"
```

It must print `84532` and the address of the vault. A `cast send` below asks for the password and sends at once. Its
answer must have `status 1 (success)`. With `--chain 84532` the transaction is signed for that chain only, so another
chain refuses it.

**If a `cast send` gets stuck,** wait a few minutes and run the `--check` of that section. If it shows the change, go on. If
not, run the same `cast send` again, and send nothing else from that account. It uses the same nonce until one of the two
arrives, so only one counts. "Already known", "already imported" or "underpriced" means that the first is still on its way.
For the handover to a Safe, its step 1 says how to read the check.

**`--now`:** the check compares the vault with the first settings. Name each one that has changed since then, once for each, in
every later `--check` and `upgrade.mjs`. For example: `--now cap=5000000000 --now maxDeposit=500000000`.

## Change a setting

Amounts are in the smallest unit of USDC, so 5,000 USDC is `5000000000`. The first command only simulates:

```sh
cast call "$VAULT" "setCap(uint256)" 5000000000 --from "$DEPLOYER" --rpc-url "$BASE_SEPOLIA_RPC_URL"
cast send "$VAULT" "setCap(uint256)" 5000000000 --chain 84532 --account galeon-deployer --rpc-url "$BASE_SEPOLIA_RPC_URL"
node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --check --now cap=5000000000
```

| Setting                  | Call                                 | Name for `--now`         |
| ------------------------ | ------------------------------------ | ------------------------ |
| Total cap                | `setCap(uint256)`                    | `cap`                    |
| Largest deposit          | `setMaxDeposit(uint256)`             | `maxDeposit`             |
| Approvals publisher      | `setApprovalsPublisher(address)`     | `approvalsPublisher`     |
| Approvals encryption key | `setApprovalsEncryptionKey(bytes32)` | `approvalsEncryptionKey` |

## Upgrade

The bundle has two releases to rehearse with, 2 and 3. They change nothing but the release number. A vault that has run
them needs a higher number for its next real release, so rehearse on a copy unless you want that.

1. Simulate, and then create the new code. It has no power by itself. The second command asks for its planned address:

   ```sh
   node upgrade.mjs --network base-sepolia --settings settings.base-sepolia.json --release 2
   node upgrade.mjs --network base-sepolia --settings settings.base-sepolia.json --release 2 --send --account galeon-deployer
   ```

2. It has compared the new code with the build and simulated the upgrade. Now make the vault run it. In the first command,
   put the address that it showed after "The new code is at". Don't take one from the record, which can have several:

   ```sh
   CODE=<address of the new code>
   cast send "$VAULT" "upgradeToAndCall(address,bytes)" "$CODE" 0x --chain 84532 --account galeon-deployer --rpc-url "$BASE_SEPOLIA_RPC_URL"
   node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --check
   ```

   The check must say `release 2`.

If the first step stops, run the same command again. The record now also has the upgrade, so commit it again as
in step 10. After a move to a newer bundle, copy it from `galeon-bundle-new` there, because the record in `galeon-bundle`
doesn't have the upgrade.

## Hand both roles over to a Safe

The Safe must exist on Base Sepolia. **The script can't tell a Safe from any other contract, so read its owners and its
threshold before you name it.** The threshold is how many owners must sign:

```sh
SAFE=<address of the Safe>
cast call "$SAFE" "getOwners()(address[])" --rpc-url "$BASE_SEPOLIA_RPC_URL"
cast call "$SAFE" "getThreshold()(uint256)" --rpc-url "$BASE_SEPOLIA_RPC_URL"
```

Go on only if the owners are exactly the people you expect, and the threshold is at least 1. If a call fails or shows an
owner you don't know, it is the wrong address, and nobody might control the vault after the handover. **With a threshold of
1, any one owner has both roles and can take everything,** so use at least 2.

1. Name the Safe for both roles. Until it accepts, the deployer keeps them, and naming the zero address takes the offer back:

   ```sh
   cast send "$VAULT" "nameSettingsAdmin(address)" "$SAFE" --chain 84532 --account galeon-deployer --rpc-url "$BASE_SEPOLIA_RPC_URL"
   cast send "$VAULT" "nameUpgradeAdmin(address)" "$SAFE" --chain 84532 --account galeon-deployer --rpc-url "$BASE_SEPOLIA_RPC_URL"
   ```

   **If one of them gets stuck,** run the check of step 4. It fails here in any case, so read what it names:
   `pendingSettingsAdmin` shows that the first call arrived, and `pendingUpgradeAdmin` the second. Repeat only a call whose
   name is missing.

2. See whether the Safe can accept, and make the data of its two transactions:

   ```sh
   cast call "$VAULT" "acceptSettingsAdmin()" --from "$SAFE" --rpc-url "$BASE_SEPOLIA_RPC_URL"
   cast call "$VAULT" "acceptUpgradeAdmin()" --from "$SAFE" --rpc-url "$BASE_SEPOLIA_RPC_URL"
   cast calldata "acceptSettingsAdmin()"
   cast calldata "acceptUpgradeAdmin()"
   ```

3. In the Safe, make one transaction for each: `to` is the vault, the value is 0, and the data is what the command printed. Every
   signer makes the data on their own computer and compares it.
4. Check that the deployer has neither role any more:

   ```sh
   node deploy.mjs --network base-sepolia --settings settings.base-sepolia.json --check --now settingsAdmin="$SAFE" --now upgradeAdmin="$SAFE"
   ```

Between steps 1 and 3 the check fails, because an admin is waiting to accept. From then on the Safe makes each change, with
data from `cast calldata`. For an upgrade, the deployer can still create the new code. Add both `--now` options, and
`upgrade.mjs` shows `to`, `value` and `data` for the Safe.
