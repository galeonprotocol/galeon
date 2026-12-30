# The vault on a local chain

This folder starts a local chain with the first test vault on it. It has the ABIs and the compiled contracts,
and no contract source. Test assets only: nothing here is audited, and the proof keys are throwaway test
keys. Every command in this guide refuses to send unless anvil answers at `http://127.0.0.1`.

To deploy to the public test network Base Sepolia, or to rehearse that, follow [BASE-SEPOLIA.md](BASE-SEPOLIA.md).

It needs Node 26 and Foundry 1.11.0, with `anvil` and `cast` on the path. Run every command from this folder.

## Start

```sh
node local.mjs up
```

This copies Base Sepolia at its latest block through the public RPC `https://sepolia.base.org`, keeps chain ID
84532, and deploys the hash contracts, the verifiers, the vault's code and the vault. It uses the USDC that is already there. It
only reads from the network. Without a network, start an empty chain with a test USDC instead:

```sh
node local.mjs up --plain
```

The copy needs `settings.fork.json`, which is only here if this folder was exported with a USDC address. Compare
that address with the public list of Circle, the issuer of USDC.

Both leave the chain running at `http://127.0.0.1:8545`, with automatic blocks, and write
`run/deployment.json`. Options: `--port 8600`, `--fork-url <another RPC>`, and `--block <number>`, which
copies a fixed block. The public RPC may not keep the state of an old block.

**Read the vault's address from `run/deployment.json` after each start.** On a copy it changes with the block,
because it depends on how many transactions the deployer has sent. With `--plain` or the same `--block` it is
always the same. A proof is made for one vault address, one chain and one token.

## Fund

Each of anvil's ten test accounts starts with 10,000 ETH and 1,000 USDC. To set the USDC balance of any address:

```sh
node local.mjs fund 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC 250.5
```

It sets the balance and doesn't add to it. To give ETH to another address, 1 ETH here:

```sh
cast rpc anvil_setBalance <address> 0xde0b6b3a7640000 --rpc-url http://127.0.0.1:8545
```

A deposit needs an allowance first. The funder approves the vault for the value plus the fee.

| Test account | Role                                                                               |
| ------------ | ---------------------------------------------------------------------------------- |
| 0            | Deployer. It has no power over the vault                                           |
| 1            | Approvals publisher, the only one that can call publishApprovals                   |
| 2 to 7       | Free to use                                                                        |
| 8            | Settings admin: the cap, the largest deposit, the publisher and the encryption key |
| 9            | Upgrade admin. It can replace the vault's code, so it could take all the money     |

They come from anvil's standard phrase, `test test test test test test test test test test test junk`. Never send
real money to them. On public chains some of them have code that acts in their name. `up` removes it from the copy.

The approvals encryption key is the X25519 public key of the private key made of 32 bytes `0x0a`, so anyone can
open the approvals records. To use another one, change `approvalsEncryptionKey` in the settings file before `up`.

## Check and stop

```sh
node local.mjs check
node local.mjs stop
```

`check` compares the code of all contracts with `contracts.json`, compares every code hash in the record with the
deployed code, the token's too, compares every recorded transaction, and reads every setting and admin of the vault, its
release number, and the token's symbol and decimals. Each verifier must accept a real proof and refuse it with one signal
changed, which also shows that the chain has the BLS12-381 operations. It also reads from the chain which code the vault runs. If
an admin has changed something since the start, `check` fails and names it. `stop` ends the chain and removes `run/deployment.json`, because that vault is gone.

## Step by step

To run the chain yourself, start anvil in one terminal:

```sh
anvil --network base --chain-id 84532 --fork-url https://sepolia.base.org
```

Then deploy from another one. The first command only simulates, and the second deploys. Leave out `--fork-url`
above and use `settings.plain.json` for an empty chain.

```sh
node deploy.mjs --settings settings.fork.json
node deploy.mjs --settings settings.fork.json --send
node deploy.mjs --settings settings.fork.json --check
```

The record goes to `deployment.json`, and a second deployment doesn't replace it: move it, or name another file
with `--out`. Stop anvil with Ctrl+C. `local.mjs` doesn't manage a chain started this way.

## Files

| File                                        | What it is                                                                            |
| ------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GaleonVault.abi.json`                      | The vault's calls, events and errors for an app. The calls of the admins aren't in it |
| `TestUsdc.abi.json`                         | The test USDC. Anyone can mint. It has no `name`, no permit and no ERC-3009           |
| `contracts.json`                            | Creation code and deployed code of every contract, with their hashes and the commit   |
| `config.json`                               | What `configId` stands for: the Keccak-256 of this file                               |
| `proofs.json`                               | One real proof for each verifier, made with the test keys                             |
| `settings.fork.json`, `settings.plain.json` | The settings, public values only. `token` is an address, or `test` for the test USDC  |
| `settings.base-sepolia.json`                | The settings for Base Sepolia, public values only                                     |
| `local.mjs`, `deploy.mjs`                   | The commands above. `deploy.mjs` also deploys to Base Sepolia                         |
| `rehearse.mjs`, `upgrade.mjs`               | The commands of `BASE-SEPOLIA.md`                                                     |
| Other `.mjs` files                          | Parts of these commands                                                               |
| `run/`                                      | Made by `up`: the record, the log and the process of the running chain                |

Reading `contracts.json` compares each hash with its code, so a damaged file is refused. `commit` is where the build
comes from. It is `null` for a bundle exported with `--allow-changes`, which only works on a local chain. `settingsSha256`
is the hash of `settings.base-sepolia.json`, and `isRehearsal` marks a release that is only for a rehearsal.

Deploying, simulating and checking refuse any `configId` in the settings that isn't the hash of the `config.json`
that came with this folder. They can't notice when both are changed together.

The vault is a proxy, so it has two contracts: `vault` is the address to use, and `vaultCode` the code it runs. Never
send a call to `vaultCode`: it refuses every operation. To call as an admin, for example to change the cap:

```sh
cast send <vault> "setCap(uint256)" 5000000000 --unlocked --from <settings admin> --rpc-url http://127.0.0.1:8545
```

In a record, `addresses` has every contract, `release` the number of the vault's code, and `codeHashes` the
Keccak-256 of the code at each address. The hash of `vault` is the same for every vault, because it is only the
proxy. The hash of `vaultCode` depends on the fixed values, on its own address and on the other addresses. For a copied USDC it is the hash of the proxy
only. Start reading events at `deploymentBlock`.
