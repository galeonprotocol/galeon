# Protocol contracts

The first test vault, written independently. Test assets only: it isn't audited, and the generated hash
code has had no review. **The vault can be upgraded, and the upgrade admin could take all the money in it.**
A settings admin can change four settings, and an approvals publisher can change the approved root. Neither
of them can move funds. Whoever made the test proof keys could forge a withdrawal, so these keys are for
test money only.

The vault is one address with OpenZeppelin's `ERC1967Proxy`, and the code behind it is
`UpgradeableGaleonVault`. `FixedGaleonVault` is the same vault without the upgrades.

| Path                                        | What it is                                                                                     |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `src/IGaleonVault.sol`                      | Every call, read, event and error that an app needs                                            |
| `src/Poseidon.sol`                          | How to call the hash contracts, and the field size check they need                             |
| `src/LeanTree.sol`                          | The tree that both the notes and the owners use                                                |
| `src/VaultTrees.sol`                        | The vault's trees, root records and root rules. Internal functions only                        |
| `test/`                                     | Tests, and in `test/vectors/` the values of the wallet library to match                        |
| `abi/GaleonVault.json`                      | The interface as a JSON ABI, for the app and the relay. Never edit it by hand                  |
| `abi/GaleonVaultAdmin.json`                 | What the two admins need, as a JSON ABI. Never edit it by hand                                 |
| `abi/entries.txt`                           | The reviewed list: one readable line per entry of the ABI. Edited by hand only                 |
| `abi/other-entries.txt`                     | What else each vault has, such as the calls of the admins. Edited by hand only                 |
| `abi/storage.txt`                           | Where the vault keeps each variable. Edited by hand only                                       |
| `test/vectors/config.json`                  | What `configId` stands for: the Keccak-256 of its exact bytes. Never edit or format it         |
| `test/VaultAbi.t.sol`                       | Pins the hash of the compiler's ABI, and the bytes of a sample of each entry                   |
| `scripts/export-abi.mjs`                    | Writes both JSON ABIs and their copies in `packages/vault-abi`, or checks them, with the lists |
| `scripts/abi-vectors.mjs`                   | Makes the hashes in the ABI test and the example below with ethers, or checks them             |
| `test/vectors/public-return-signature.json` | An example of what an owner signs for a public return. Its phrase is public: never for funds   |
| `test/SignatureExample.t.sol`               | Makes that example again with Foundry, and the vault's own code accepts it                     |
| `generated/poseidon.json`                   | Creation code of the two hash contracts. Never edit it by hand                                 |
| `scripts/poseidon.mjs`                      | Generates that file, or checks it. `scripts/poseidon-constants.json` has its constants         |
| `src/GaleonVault.sol`                       | The vault without its creation and upgrades: operations, settings and reads                    |
| `src/UpgradeableGaleonVault.sol`            | The code behind the proxy: that vault, with upgrades and an upgrade admin                      |
| `src/FixedGaleonVault.sol`                  | That vault without upgrades and without a proxy                                                |
| `src/Bindings.sol`                          | Proof contexts, running hashes and the owner's typed signatures                                |
| `src/Verifiers.sol`                         | How to call the three verifiers                                                                |
| `generated/verifiers.json`                  | Source and creation code of the three verifiers. Never edit it by hand                         |
| `scripts/verifiers.mjs`                     | Generates that file from the keys in `packages/circuits/keys`, or checks it                    |
| `scripts/proofs.mjs`                        | Writes the real proofs as call data for the tests, or checks them                              |
| `test/RealCalls.sol`                        | The calls with real proofs, and the same calls with one value changed                          |
| `test/VaultModel.sol`                       | What the vault should hold after each call, and the comparison with it                         |
| `test/SettingsModel.sol`                    | What the settings, admins and code should be after each change                                 |
| `test/LaterReleases.sol`                    | Code to upgrade to: good releases, and each kind of bad one                                    |
| `local/`                                    | Runs the vault on a local chain, or deploys it to Base Sepolia: commands, settings and tests   |
| `local/RehearsalReleases.sol`               | Two releases that only change the release number, to rehearse upgrades with                    |
| `scripts/export-bundle.mjs`                 | Writes `local/` with the ABIs and compiled contracts into a new folder, without source         |
| `scripts/commit.mjs`                        | The commit of a clean working tree, which the export writes into the bundle                    |
| `snapshots/VaultGas.json`                   | Gas of whole transactions. `forge test` fails if it changes                                    |
| `snapshots/TreeGas.json`                    | Gas of one insert in each tree. `forge test` fails if it changes                               |
| `snapshots/CallSize.json`                   | Bytes of each call. `forge test` fails if it changes                                           |

It needs Foundry 1.11.0, which gets Solidity 0.8.39 by itself, and the packages of the repository
(`pnpm install --frozen-lockfile`), because the proxy comes from `@openzeppelin/contracts` 5.6.1. From this
folder:

```sh
forge test
pnpm test:no-yul # after forge test: the suite with only the Yul optimizer off, without the gas snapshots and the 24,000 byte limit
pnpm abi:export # after any change to the interface
pnpm abi:check
node scripts/abi-vectors.mjs --check ../../node_modules/.pnpm/ethers@6.13.5/node_modules/ethers
pnpm poseidon:check # downloads the pinned generator and compares the result
pnpm verifiers:check # makes the verifiers again from the keys, and the call data of the real proofs
```

To run the vault on a local chain, write the bundle into a folder that doesn't exist yet and follow the
[README](local/README.md) inside it. The deployment simulates by default, sends only to anvil on 127.0.0.1,
and compares the code of every contract and every setting with the local build. Take the USDC address from
its issuer's public list. Without one, the bundle only starts an empty chain with the test USDC.

```sh
pnpm local:export cache/bundle --usdc 0x036CbD53842c5426634e7929541eC2318f3dCF7e
pnpm local:test # starts and stops its own local chains
```

The export refuses uncommitted changes and writes the commit into the bundle. With `--allow-changes` it names none,
and the bundle only works on a local chain.

The same bundle can deploy to the public test network Base Sepolia, for test money only, and to no other public
network. That is a separate route with stricter rules, signed with an encrypted keystore:
[local/BASE-SEPOLIA.md](local/BASE-SEPOLIA.md). It also has a rehearsal of the whole route on a local copy.

`abi:export` writes two ABIs: `GaleonVault.json` for the app and the relay, and `GaleonVaultAdmin.json` for the
two admins. The second has every call, event and error of `UpgradeableGaleonVault` that isn't in the first, except those
that the script names as of no use to an admin, and the reads and events that show a change. It writes the same bytes to
`packages/vault-abi`, for people who don't open this folder. The [README](../vault-abi/README.md) there says how
to use the second one in a Safe.

`abi:check` fails if one of the four files is missing, if one isn't what the compiler says, or if a copy differs
by one byte. It also fails if a vault has a call, event
or error that is neither in the interface nor in `abi/other-entries.txt`, or if a stored variable isn't where
`abi/storage.txt` says. `forge test` and `abi:check` both fail if
an entry is added or removed, or if a name, type, order, `indexed`, return type or mutability changes.
The test only says that something changed. `abi:check` shows the line. A JSON ABI doesn't list the members
of an enum, so `abi:check` can't see them. Only the test covers them: it pins the last member of each
enum, which catches an added one, and its samples catch a change in their order.

The Solidity tests read only files of this folder and what Foundry has just built in `out/`. An old `out/`
can make the ABI test fail. It is only build output, so delete it and run `forge test` again.
`local/config.test.mjs` also reads the keys in `packages/circuits/keys`.

`configId` is the Keccak-256 of `test/vectors/config.json`. The tests compare that file with the code: tree
depths, envelope length, verification keys and signal order. The vault can't check what `configId` stands
for, so the deployment script refuses any `configId` that isn't the hash of the `config.json` it comes with.
It looks for `../test/vectors/config.json` first, which is the file in this workspace, and then for the one
next to it, which is the copy in an exported bundle. It can't notice when that file and the setting are
changed together.

`test/VaultBase.sol` fixes one chain, time, set of accounts and vault address for all vault tests, because
real proofs are made for them. `test:no-yul` builds in `cache/no-yul/`, but its ABI test still reads
`out/`, so it needs a normal build first. It uses the stored code of the hash contracts and verifiers.

Two harnesses can set the size of a tree, a counter or a record, to reach limits that would take too many
calls. They skip no check, and refuse to deploy outside Foundry's local chain.

The vault tests run on the real proxy. The main line also runs on the vault without upgrades. `test/CodeSize.t.sol`
fails if either vault has more than 24,000 bytes of code in the normal build, which is the one that gets deployed.
The build without the Yul optimizer is only for tests and may use Ethereum's limit of 24,576, which has its own test.

`test/vectors/vault-proofs.json` has those real proofs, written by `scripts/proofs.mjs`. `verifiers:check`
compares only `proofs.json`. If a proof or one of its values in `vault-proofs.json` changes, the vault
refuses it and the tests fail.

To see how often the random sequences reach each operation, with a larger sample than usual:

```sh
forge test --match-test testSequencesReachEveryOperation --gas-limit 20000000000 -vv
```

If the gas changes on purpose, or a gas test is renamed or removed, run this and then Prettier on
`snapshots/`. Forge never removes an old number, so the folder is deleted first:

```sh
rm -rf snapshots
forge test --match-contract GasTest --gas-snapshot-check=false --gas-snapshot-emit=true
```

To change the ABI on purpose, edit the interface and `abi/entries.txt`, run `abi:export`, then run
`abi-vectors.mjs` without `--check` and copy its hashes into the test. The app and the relay then need
the new ABI.

The `Test Contracts` job in CI runs `forge fmt --check`, the whole suite, `test:no-yul`, `abi:check`,
`poseidon:check`, `verifiers:check`, the check of the ABI hashes and of the signature example, and `local:test`, on Linux with Foundry and
Solidity pinned by SHA-256. `forge test` alone says nothing if a saved gas number or file is missing, or if
no test writes it any more. So the job deletes the saved files, measures again, and fails if the result
isn't exactly what is committed. It tests the route for Base Sepolia on an empty local chain with a test USDC at the
real address. It doesn't start a copy of Base Sepolia, which needs a public network, and
only the tests that use `vault-proofs.json` check it. The repository-wide `lint`, `typecheck` and
`build` don't cover the contracts, because this package has no script with those names.

## Who can do what

| Role                | Can                                                                                                                                                     | Can't                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- |
| Settings admin      | `setCap`, `setMaxDeposit`, `setApprovalsPublisher`, `setApprovalsEncryptionKey`                                                                         | Upgrade, or move money       |
| Upgrade admin       | `upgradeToAndCall`: replace the code at once, without a wait. **So it could take all the money.** Also `giveUpUpgrades`, which ends this power for good | Change the settings directly |
| Approvals publisher | `publishApprovals`                                                                                                                                      | Anything else                |
| Anyone              | Register, deposit, withdraw and pay with a valid proof, and send a public return that the owner signed                                                  | Change a setting or the code |

- One account may have both admin roles. The publisher must be different from both. This is checked when a
  publisher is named and when an admin accepts.
- An admin hands its role over in two steps: `nameSettingsAdmin` or `nameUpgradeAdmin`, and then the new one
  calls `acceptSettingsAdmin` or `acceptUpgradeAdmin`. Naming the zero address takes the offer back.
- The settings admin can't give up its role, because a lost publisher could then never be replaced.
- **The settings admin can stop withdrawals and private payments indirectly**, by naming a publisher that
  publishes zero. Public returns still work.
- The settings admin can stop one handover of the upgrade admin, by naming the account that is waiting to accept as
  publisher. The upgrade admin keeps its power and can name another account.
- After `giveUpUpgrades` nobody can ever upgrade the vault, not even someone who was waiting to accept. The
  settings admin keeps its role.

### Settings

| Setting                  | Rule                                                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cap                      | From 0 to `settingsMax`. It may go below what the vault owes: then deposits get `CapExceeded`, and nothing else changes                                                                                             |
| Largest deposit          | From 0 to `settingsMax`. A larger one gets `DepositTooLarge`                                                                                                                                                        |
| Approvals publisher      | Any account that is no admin. Zero removes it: nobody can publish, and the approved root stays. To take back a bad root, name a publisher who publishes zero before you remove it                                   |
| Approvals encryption key | Never zero. It only applies to later deposits. The vault can't open a record, so it accepts one that is sealed to the old key. Keep every old private key, or such a deposit can only leave through a public return |

No value of these settings by itself blocks a withdrawal or a public return. The same value again is allowed. Each change has an event
with the old and the new value, and creating the vault sends the same events for the first values. While the
running code is honest, the events alone give the whole history of settings, admins and code.

### What never changes

The chain, the address, the token, `configId`, `version`, the deployment block, the three verifiers, the two hash
contracts and `settingsMax`. An upgrade can't change the chain or the address, and it compares the others:

- New code with another token, `configId`, `version`, maximum, verifier or hash contract is refused with
  `FixedValueChanged`.
- New code without a higher release number is refused with `ReleaseNotHigher`.
- After the switch, the vault reads all of them again through its own address. The release number must still be
  higher, and the new code must give the same one directly and through the vault.
- Before and after the switch, the vault also reads the deployment block, the summary, the total owed, the settings,
  the admins and `hiddenValues()`: the signing domain, the number of deposits, and one test record for each map of
  roots, owners, notes and spent notes. If one differs, for example because a variable has moved or two maps have
  changed places, the whole upgrade is undone with `StateChanged`.

A test record is a fixed value in the storage slot of the map itself, written when the vault is created. Solidity
never uses that slot, because every entry is at a hash. So no owner, note or nullifier leads to a test record, and
no operation or other read can meet one. `test/TestRecords.t.sol` checks this with real calls.

**This stops mistakes, not a dishonest upgrade admin.** Code can give all the right answers and still take the
money, or give an owner a second nullifying key. `testWhatTheComparisonsMiss` shows it.

### How to check the code that runs

The code at the vault's address is only the proxy. It is the same for every vault and never changes, so its hash
says nothing about what runs.

1. Read `implementation()` and `release()` from the vault. Then read the proxy's own storage, which doesn't
   depend on what the code says: `cast implementation <vault>`. Both addresses must be the same.
2. Build the release from its source, and compare the code at that address with it. The compiler leaves places
   for the fixed values and for the address of the code itself, so fill them in first. For a vault on a local chain, in a bundle that you exported from that
   source, `node deploy.mjs --settings settings.plain.json --check` fills them in and compares the code. For Base Sepolia,
   `local/BASE-SEPOLIA.md` has the command.
3. Watch `CodeReleased`, or the proxy's `Upgraded`. An upgrade from this release sends both, and it counts at once.
   Dishonest new code could change the code again without an event, so also read the proxy's storage regularly, as
   in step 1.

### Before an upgrade

An upgrade may add operations that need no new verifier, hash or note format. A new kind of proof needs a new vault.

The upgrade can't notice everything:

- a change to the inner nodes of the two trees. Only their roots and sizes are compared;
- a change to any record other than the test ones, such as one owner, note, spent note or past root, or to the fields
  inside a record;
- a new map, because it has no test record;
- a map and the approvals encryption key in each other's place, if the key has the value of that map's test record;
- anything that a dishonest upgrade admin wants to hide.

So a person checks each release by hand:

- Review the whole new code. No function may change an owner's nullifying key.
- No function, and no call that comes with the upgrade, changes a record or a tree node except as the operations do.
- New variables only come after the last one. Add their lines to `abi/storage.txt` and to
  `test/StorageOrder.t.sol`, and change no existing line. The structs stay as they are.
- No `transient` variable comes before `entered`. The old code sets that guard, and the new code reads it in the same
  transaction.
- The signing domain, the typed messages, the tags and the order of what each hash covers stay the same. The upgrade
  only compares the domain.
- `Fixed`, `Hidden` and the test records stay the same.
- Raise `release`. Going back to earlier code needs a higher number too, so have the last good code ready
  with one.
- Rehearse two upgrades in a row on a local copy: to the new code, and from it to another. If the new code's
  own upgrade function is broken, the vault can never be upgraded again.
- An app that doesn't know the new release should keep reading and offering public returns, and wait with new
  deposits until it is updated.

## Rules the ABI can't show

- A fee above zero needs a recipient other than the vault in every operation, or the call reverts with
  `WrongFeeRecipient`.
- `viewingKey` may be at or above the field size `r`. It is raw bytes, is only stored and never goes
  into Poseidon. Every other number sent to an operation must be below `r`.
- A registration needs a viewing key above zero, or it reverts with `ZeroViewingKey`.
- The field size is checked first, for every number, also when nothing is approved. Any number at or
  above `r` gets `NotBelowFieldSize`. An amount from 2^128 up to `r` gets `AmountTooLarge`.
- Reads accept any number. For one that can't exist, they answer that it isn't spent, issued or known.
- While nothing is approved, every approved root below `r` gets `NothingApproved`, before any other error
  about that root. The app has to wait, because a new proof wouldn't help.
- An approvals update has a root and a size that are both zero, which means nothing is approved, or both
  above zero. If only one is zero, it reverts with `ApprovedRootSizeMismatch`, which is checked before
  `TooManyApprovals`.
- `RootPublished` is emitted for all three trees: state, keystore and approved. Its size is fixed, so
  its cost doesn't grow with the number of users.
- `KeysRegistered` has both `leafIndex` and `position`, which are equal in this vault. `position`
  leaves room for key changes in a later vault.
- A public return without a signature has no deadline. Only the owner can send it, with no fee. With a
  signature, everything signed counts, the deadline too, whoever sends it.
- The hash contracts reduce their inputs, so `x` and `x + r` give the same hash. `VaultTrees` refuses
  such values itself. Any other code that calls the hashes must call `requireField` first.
- A verifier answers false for a wrong proof, and uses all the gas it gets if a point isn't valid. Whoever
  sends a call should simulate it first.
- `NotEnoughGas` means that too little gas was left to check the proof. It says nothing about the proof: the
  app sends the same call with the same proof again, with more gas. It is checked after every other check of
  the call, just before the proof. Errors of the USDC transfers come later. `InvalidProof` is only for a proof
  that the verifier refused with enough gas, or one that isn't 512 bytes.
- After that check, a call can still run out of gas. Then it reverts without an error of the vault, changes
  nothing, and needs more gas too.
- The gas needed for each proof is a fixed number in the vault, about 1% above what a good proof needs at
  the prices of EIP-2537. It is a lower limit only, and the verifier gets all the gas that can be passed on. If
  those prices rise, calls with enough gas keep working, but the numbers are then too low to notice every
  call with too little.

- Final answers come first: already spent, already used and already registered are checked before the
  deadline and the roots.
- The calls of the admins and their errors aren't in the ABI of the app. They are in `abi/GaleonVaultAdmin.json`, and
  `abi/other-entries.txt` lists everything that the app's ABI leaves out.
  Two of the errors in that list can also come from other calls: `WrongSetting`, only when a contract is deployed, and
  `ReentrantCall`, when a call comes from inside another operation. The call to the new code that can come with
  an upgrade is inside one too.
- The code contract behind the proxy is no vault. It refuses every operation with `UUPSUnauthorizedCallContext`,
  and nobody can initialise it.
- `DepositTooLarge` is checked just before `CapExceeded`.
- The constructor of the code asks both hash contracts for one known hash, and each verifier about an empty
  proof, which must get `false`. Any other answer, or none, stops the deployment, normally with `WrongSetting`.
  One that uses up the gas stops it without that error. With too little gas left to ask, the deployment stops
  with `NotEnoughGas`. The constructor can't notice a verifier made from
  another key, a contract that is right for that one question only, one whose behaviour can change later,
  a wrong token, or a chain without the BLS12-381 operations. So whoever deploys the vault should also
  compare the vault's own code, as above, and the code of all five contracts, whose addresses anyone can read
  from the vault (`depositVerifier`, `withdrawalVerifier`, `publicReturnVerifier`, `hash2` and `hash3`), and the token's
  address, and try a deposit, a withdrawal and a public return with a second owner before sharing the
  address.

## What the owner signs for a public return

| Who sends the call | Fee        | Signature             | Fee recipient and deadline                          |
| ------------------ | ---------- | --------------------- | --------------------------------------------------- |
| The owner          | Zero       | Not needed: send `0x` | Not checked                                         |
| The owner          | Above zero | Needed                | Checked, and they must be the ones the owner signed |
| Anyone else        | Any        | Needed                | Checked, and they must be the ones the owner signed |

The signature is EIP-712 typed data, with this type:

```
PublicReturn(bytes32 configId,uint256 nullifier,uint256 fee,address feeRecipient,uint256 deadline)
```

| Field          | Type      | Value                                                                                  |
| -------------- | --------- | -------------------------------------------------------------------------------------- |
| `configId`     | `bytes32` | What `configId()` of the vault answers                                                 |
| `nullifier`    | `uint256` | The `nullifier` of the call                                                            |
| `fee`          | `uint256` | `terms.fee`, in the smallest unit of USDC. Below `terms.value`                         |
| `feeRecipient` | `address` | `terms.feeRecipient`. With a fee, neither zero nor the vault. Without one, any address |
| `deadline`     | `uint256` | `terms.deadline`, in seconds. The signature counts while the block time is below it    |

The domain has these four fields and no `salt`. It is the same for a registration:

| Field               | Type      | Value                                                        |
| ------------------- | --------- | ------------------------------------------------------------ |
| `name`              | `string`  | `Galeon`                                                     |
| `version`           | `string`  | `1`. This isn't the `version()` of the vault                 |
| `chainId`           | `uint256` | The chain of the vault                                       |
| `verifyingContract` | `address` | The vault's own address, never the one of the code behind it |

[`test/vectors/public-return-signature.json`](test/vectors/public-return-signature.json) is one example, with the
digest and the signature. Its `typedData` has the form that `eth_signTypedData_v4` takes. For ethers, leave
`EIP712Domain` out of the types. **Its recovery phrase is public, so it must never hold funds.** Its vault address
is a placeholder and its `configId` is the one of this vault.

- The signature is `r`, `s` and `v` in 65 bytes, with `v` 27 or 28 and the low `s`. Any other gets
  `InvalidSignature`. It must come from the key of `terms.owner`. The message doesn't name the owner.
- The commitment, the value, the label and the keystore root aren't signed. The proof covers them, with the
  nullifier and the owner. It doesn't cover the fee, its recipient or the deadline: only the signature does.
- If `signature` isn't empty, the vault checks it and the deadline, also when the owner sends the call and when
  the fee is zero.
- A signature has no nonce. It stays good until its deadline or until the note is spent.
- **The owner alone, without a fee or a signature, gets neither its fee recipient nor its deadline checked.** The
  deadline can be zero or in the past. It only has to be below `r`, like every number. The event
  `PublicReturn` still repeats the fee recipient of the call, so ignore it when the fee is zero.
- With an empty signature, any other sender gets `CallerNotOwner`, and an owner with a fee gets `FeeNotSigned`.

## Limits of this test vault

- **Upgrades.** The upgrade admin can replace the code in one transaction, without a wait. Whoever has that
  key could take all the money. Nobody can notice an upgrade in time to leave. On Base Sepolia one account
  deploys the vault and has both admin roles, for test money only.
- **Approvals publisher.** It can publish any root below `r` with a size from 1 to 262,144, or zero for
  both, and it counts at once. The vault can't check that the root covers real deposits. So the publisher
  can stop every withdrawal and private payment. It can't move funds, add notes, or stop registrations,
  deposits or public returns.
- **Small approved sets.** A withdrawal proves that its deposit is in the approved set. The fewer deposits
  the set has, the easier the withdrawal is to link to one of them. With one, the link is certain.
- **Approvals updates.** Only the current approved root works. When another one is published, withdrawals
  and private payments already on their way are refused and need a new proof. Publishing the same root again
  changes nothing for them.
- **Places.** There are 4,194,304 places for notes, and each deposit, withdrawal and private payment takes
  one. There are 262,144 for owners and 262,144 for deposits. No place is ever freed, by a public return
  either, and anyone can use them up. Once the notes are full, withdrawals stop too, and a public return is
  the only way out.
- **Blocked owners.** A public return pays only the owner. If USDC blocks the owner's address, it reverts,
  with a signature and a fee too. A withdrawal can pay another address, but only if the deposit is
  approved. So an owner who is blocked and whose deposit isn't approved has no way out.
- **What a public return shows.** Its event has the owner, the commitment and the label together, with the
  value. The commitment shows which transaction made the note. All notes that come from one deposit have
  its label, so their public returns can be linked to each other. An approved leaf is the hash of a label,
  and the ordered leaves are meant to be in a public log of the approvals service. So anyone who sees the
  label can look for its leaf there. If that shows which deposit the leaf is for, the withdrawal or private
  payment that made the note can be linked to that deposit.
- **Cap.** No deposit takes the total owed past the cap, and the cap never goes above `settingsMax`. Anyone
  with enough test USDC can fill it, with many deposits if each one is limited. Then nobody can deposit until
  money leaves or the settings admin raises the cap.
- **Encryption key.** A deposit that was on its way while the key changed is accepted with a record for the old
  key, and no event of the deposit shows it. An app can compare the key it used with the vault's key at that
  block.
- **Fees of withdrawals.** The fee may equal the amount, and then the destination gets nothing. The proof
  covers both, so only whoever made the proof can choose this.
- **Signatures.** An owner must be able to make a plain ECDSA signature: 65 bytes, with a low `s`. The
  vault never asks a contract whether it agrees (ERC-1271), so a contract without a key of its own can't
  register or own a note that can be spent. It can still fund a deposit, receive a withdrawal or a fee,
  and be the approvals publisher. An account that has both a key and code can be an owner.
- **Gas.** Clients should estimate the gas of each call, and not rely on the vault's fixed minimums. If the
  prices of curve operations rise, these can be too low, and a call with too little gas can then get
  `InvalidProof` for a good proof.
- **Nullifying key.** An owner's nullifying key must never change. The nullifier of a note is made from it,
  so with another key the same note would have a second nullifier and could be spent twice. This vault
  stores the key's hash once and has no call that changes it. A later release could have one, and no check in
  the vault can prevent that, so each review must. A later vault must keep this rule for the same notes.

## Start with an isolated checkout

```sh
git clone --no-recurse-submodules https://github.com/galeonprotocol/galeon.git galeon-clean
cd galeon-clean
git config --local submodule.recurse false
test ! -e packages/0xbow/.git
```

Keep the submodule uninitialized. Open only the clean checkout in the editor.
Start a fresh session with automatic context and repository indexing disabled.
A fresh clone does not undo prior exposure to restricted sources.

Only the designated contract author may implement contracts, including tests
and interfaces. Use only approved specifications, circuit sources, released
symbols and verification keys at the approved revision. Never consult upstream
contracts, their documentation, SDK commentary on their behavior, or prototype
implementations. Stop if a source is uncertain or a session has seen restricted
material. Independent review applies to every change.

Record each authored source in [PROVENANCE.md](PROVENANCE.md) before review.
Keep generated verifier exports outside the authored tree. Preserve their
exact bytes and record the generator, source key and output hashes in the
release manifest.

Run `node scripts/check-provenance.mjs` from the repository root. The checker
locates this package by its `galeonCleanRoom` marker. Keep exactly one marked
workspace when renaming it.
