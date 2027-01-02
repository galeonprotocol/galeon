# Repository layout for the 2027 build

This is the target layout of this repository for the 2027 design described in
[decision record 0001](decisions/0001-2027-architecture.md). Folders marked
"planned" don't exist yet. Each one is created in the pull request that adds its
first code, so the tree only ever shows work that is real. The first vault is on
a test network, and nothing here is audited.

```
galeon/
├── apps/
│   ├── site/                # Public site (exists)
│   ├── app/                 # Recipient wallet (exists)
│   ├── relay/               # Sends calls with the gas sponsored (exists)
│   ├── history/             # Serves the vault's public events in files (exists)
│   └── dashboard/           # Organization dashboard (planned)
├── packages/
│   ├── wallet-core/         # Wallet logic (exists)
│   ├── stealth/             # Stealth addresses (exists)
│   ├── circuits/            # Proof circuits and test keys (exists)
│   ├── prover/              # Rust/WebAssembly prover (exists)
│   ├── protocol-contracts/  # Contracts, separate authorship (exists)
│   ├── vault-abi/           # Generated ABI of the test vault (exists)
│   ├── eslint-config/       # Shared lint rules (exists)
│   └── 0xbow/               # Upstream reference, uninitialized
├── research/2027/           # Feasibility runs
└── docs/                    # Decision records, this file, litepaper
```

## Apps

- **`apps/site`** is the Next.js marketing site at
  [galeonprotocol.org](https://www.galeonprotocol.org). It holds no wallet code.
- **`apps/app`** is the wallet that people receive and withdraw with. It is
  a client-only static web app: keys, notes and proofs stay on the device, and
  no Galeon server sees them. It has to run on low-end devices. It needs a
  deployed vault. Its screens, its logic and the vault
  sit behind separate interfaces, so a contract or a new design replaces one part.
- **`apps/dashboard`** will be the tool organizations use to send payouts and
  look after the accounts they manage for recipients.
- **`apps/relay`** sends people's registrations and withdrawals to the first test
  vault on Base Sepolia, so nobody needs ETH. Each call goes as an ERC-4337 user
  operation from one relay account, and Pimlico's paymaster pays the gas. It
  can't change a withdrawal, because the vault binds the amount and destination
  into the proof. Anyone may send a call to the vault, so the relay is a
  convenience and people can go around it. Its
  [README](../apps/relay/README.md) says what the relay, the bundler and the
  paymaster can each see.

- **`apps/history`** publishes the vault's public events in fixed files, the same for
  everyone, so that a low-end device doesn't have to read the chain from the start. It
  takes no question about a person, and nobody needs it to get money out. It is built and
  tested, and neither online nor used by the app. Its
  [README](../apps/history/README.md) says what it learns and what it could fake.

### Rules for the MVP

- **What we publish runs on a deployed contract.** The app put online talks only to
  the vault on Base Sepolia. Simulated vaults exist only inside automated tests, so
  nobody mistakes one for the product. The app can't be built for publishing without a
  deployed vault.
- **One vault at a time.** Each vault is its own crowd, so a second one leaves fewer
  people to hide among. A new vault opens when the current one is full, when a new
  version needs it, or when an organization has to keep its funds apart.
- **One wallet and one phrase per person.** The keys of every vault come from the same
  12 words, as [record 0001](decisions/0001-2027-architecture.md) decided. The app
  handles vaults by itself and never asks people about them.
- **No gas for people.** They never need ETH, and the app never mentions it.
- **Spanish and English.** The app follows the device's language.

### Ready for collection and helper flows

People who receive hundreds or thousands of small payments will get two flows
after the MVP: a collection address and an opt-in helper. Neither ships in the
MVP, and their designs will come in their own decision records. The wallet is
built ready for them from its first version, so adding them doesn't mean
reworking it:

- the balance model has room for states other than spendable, such as funds
  waiting at a collection address or with a helper the person chose;
- routes are organized so the new screens slot in beside the existing ones;
- user messages are kept in one place, with room for the texts these flows
  need.

## Packages

- **`packages/wallet-core`** holds the wallet logic that both apps share: keys
  from one recovery phrase, notes, scanning and restore.
- **`packages/stealth`** is the ERC-5564 scheme 1 stealth address library,
  with keys derived from the recovery phrase. It started in the 2025 prototype,
  keeps none of the prototype's paths, and has not been audited.
- **`packages/circuits`** builds the circuits the vault verifies, which use the
  Privacy Pools v2 circuit logic moved to the BLS12-381 curve. It holds the
  verification keys of the first test vault and the script that checks them. One
  machine made those keys, so they are for test assets only.
- **`packages/prover`** is the prover the wallet calls, written in Rust with
  arkworks and compiled to WebAssembly. Where a browser can't run it, snarkjs
  takes over behind the same interface.
- **`packages/protocol-contracts`** is the contract workspace. Only the
  designated contract author writes code there, in an isolated checkout, as
  [CONTRIBUTING.md](../CONTRIBUTING.md) describes. Other work doesn't open it.
- **`packages/vault-abi`** is the ABI of the first test vault, for the app and
  the relay. The contract workspace generates it, so nobody edits it by hand.
- **`packages/0xbow`** is the upstream submodule, kept for reference and left
  uninitialized. Nothing builds from it, and the new contracts are not derived
  from it.
- **`packages/eslint-config`** is shared lint configuration.

## What runs where

This is the proposed layout for the parts that run outside the phone.
[Record 0001](decisions/0001-2027-architecture.md) decides the vault, the proofs
and the work plan. The operators and the order below are our current intention and
can change. The [launch guide](launch-test-network.md) puts the first version online: the app
and the approvals list as one static site on Vercel, and the relay as one process on Railway.

The vault holds the money and the phone holds the keys, so the relay, the approval
service and the node are never given a way to spend it. This depends on two things:

- **The app is genuine.** Whoever serves its code could change what it does.
- **Whoever can upgrade the vault is honest.** The first test vault and the first
  small release can be upgraded, and whoever holds that role could take the money or
  block exits. Later vaults are meant to have no such role.
  [Record 0003](decisions/0003-settings-and-upgrades.md) explains why.

| Part                   | What it does                                                                               | Who runs it                                                                                                                                              | When                                                         |
| ---------------------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Vault                  | Holds the USDC and the record of notes, spent notes and registered keys                    | The network. On the first test vault, one Galeon account will hold the settings and upgrade roles. From the first small release, a group of signers will | First test vault                                             |
| App                    | Static files. It keeps the keys, makes the proofs and rebuilds the balance                 | Galeon, and anyone who publishes a copy                                                                                                                  | First test vault                                             |
| Relay                  | Sends a person's call and has the gas paid                                                 | Galeon at first, then at least two operators                                                                                                             | First test vault                                             |
| Bundler and paymaster  | Put the relay's calls on chain and pay the gas. They see each call before it is in a block | Pimlico                                                                                                                                                  | First test vault                                             |
| Node provider          | Gives the app and the relay the vault's state and events                                   | An outside company                                                                                                                                       | First test vault                                             |
| Approvals list         | The ordered approvals behind the vault's approved root, as one file on the app's site      | The organization's script writes it, and Galeon hosts it                                                                                                 | First test vault                                             |
| Relay database         | Remembers paid calls across restarts, so the relay can run as several copies               | The relay's operator                                                                                                                                     | Before testers outside the team                              |
| History service        | Serves the vault's public events in small files, so the app reads them faster              | Anyone                                                                                                                                                   | The indexer and snapshots in record 0001's work plan         |
| Approval service       | Reviews deposits and publishes approvals in groups. It replaces the single file            | An operator other than the relay's                                                                                                                       | Before a pilot                                               |
| Organization dashboard | Prepares payouts and keeps the names of the people paid                                    | The organization, in an installation of its own                                                                                                          | Before a pilot. Record 0001 cuts it first if time runs short |
| Second node provider   | Gives the app a second answer to compare with the first                                    | Another company                                                                                                                                          | Before real funds                                            |

### Rules for the services

- **Nobody should see everything.** An organization knows names. The relay's host and
  the node see internet addresses and times. The approval service reads the approval
  record that comes with each deposit. From a pilot on, these should sit with
  different operators, because together they could connect a person to a payment. The
  first test vault doesn't separate them yet.
- **Money must be able to leave without us.** The goal is that the recovery phrase, a
  copy of the app and its circuit files, a node and a little ETH are enough for a
  public exit, which needs no approval and shows which payment is leaving. The app
  can make a public exit that the person pays for with their own ETH, but it doesn't
  restore from the phrase, so the rest isn't possible yet. It comes before real funds.
- **The phone checks what it is told.** It compares approvals and history with the
  vault's summary, so a wrong approvals list only makes money wait. The summary and
  the history come from one node, which the app has to trust until there is a second.
- **A service can move.** The addresses of the relay, the approvals and the node are in
  one file of the app, so moving one means publishing a new build. The relay also has
  to allow the app's address.
- **No server before it is needed.** Each one is something else to secure, pay for and
  watch.

### What the device keeps

The app stores two things, and both are public:

- **The circuit files**, in Cache Storage. The [prover's README](../packages/prover/README.md#files-on-the-device)
  has the details.
- **A copy of the vault's logs**, in an IndexedDB database named after the chain and the vault. It has
  the logs as the node gives them to anyone and the block they end at. No owner, address, note,
  language or balance is marked as belonging to the person on this device. Whoever looks at the device
  learns that the app was opened and when it last was, give or take three hours, and not which wallet was used.

The rules for that copy:

- Only blocks that the node calls finalized go in, and only after the whole history matched the
  vault's summary.
- It ends at a multiple of 50,000 blocks, and so does each piece of it. So it is the same on every
  device that got that far and doesn't list earlier visits, and people who come back ask the node for
  the same blocks as others who were there in those three hours.
- What comes out goes through the checks of a node's answer, then its last block has to be in the chain,
  and then the whole history has to match the vault's summary. A digest of each piece finds damage in
  the fields that the summary doesn't cover. It doesn't stop someone who can write to the device.
- A copy that is damaged, from another vault, ahead of the chain or on another branch isn't used. The
  app reads everything from the node, and replaces the copy once that read is checked. So one wrong
  answer can't destroy a good copy.
- What a node said about a finalized block isn't asked for again. For what the summary doesn't cover,
  the app trusts its node with or without a copy.
- When only what came after the copy is wrong, such as a block that the chain dropped, the app goes back
  to the last settled blocks and not to the start.
- The app never needs it. Without storage, or without room, it reads from the node as before.
- It asks for persistent storage only in browsers that decide without asking the person.

### Where the first version stops

- **Approvals.** A vault takes up to 262,144 approved deposits. In today's format that
  list would be a file of about 20 MB, too much for a low-end device to download each
  time. The approval service has to publish it in parts.
- **History.** The first time a device opens the app, it reads every event of its vault, and that gets
  slower as the vault ages. With 50,000 blocks in each request, that is 9 requests for each day since
  the vault was deployed, four at a time. After that the device keeps
  [a copy](#what-the-device-keeps) and asks only for what is new. The public node refuses whoever asks
  too much. That happened after some 650 requests in 25 seconds, which is the history of some two months.
  The app then waits and goes on, but a first visit to a vault of several months needs the history
  service.
- **The relay in memory.** The relay can keep its records in memory or in a database. In
  memory it has to run as one process, and a restart forgets the day's spending total
  and the calls it paid for.

None of this has been tested with many users.

## Other folders

- **`research/2027`** holds the feasibility runs the decision record cites.
  Anyone can repeat them.
- **`docs`** holds the decision records, this file, the [launch guide](launch-test-network.md),
  the [QA plan](qa-plan.md), the architecture diagram, the dependency inventory
  and the [v0.1 litepaper](litepaper-v0.1.md). The
  litepaper describes the 2025 prototype, so the decision record wins where
  they differ.

The 2025 Mantle prototype is not part of this layout. It is kept at the tag
[`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1).
