# Repository layout for the 2027 build

This is the target layout of this repository for the 2027 design described in
[decision record 0001](decisions/0001-2027-architecture.md). Folders marked
"planned" don't exist yet. Each one is created in the pull request that adds its
first code, so the tree only ever shows work that is real. Nothing here is
deployed or audited.

```
galeon/
├── apps/
│   ├── site/                # Public site (exists)
│   ├── app/                 # Recipient wallet (exists, simulated vault)
│   ├── relay/               # Sends calls with the gas sponsored (exists)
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
  no Galeon server sees them. It has to run on low-end devices. For now it runs
  against a simulated vault inside the page. Its screens, its logic and the vault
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

### Rules for the MVP

- **What we publish runs on a deployed contract.** The app put online talks only to
  the vault on Base Sepolia. Simulated vaults exist only inside automated tests, so
  nobody mistakes one for the product. The app on `main` still has its simulated
  vault, and it isn't published until that is replaced.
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

## Other folders

- **`research/2027`** holds the feasibility runs the decision record cites.
  Anyone can repeat them.
- **`docs`** holds the decision records, this file, the architecture diagram,
  the dependency inventory and the [v0.1 litepaper](litepaper-v0.1.md). The
  litepaper describes the 2025 prototype, so the decision record wins where
  they differ.

The 2025 Mantle prototype is not part of this layout. It is kept at the tag
[`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1).
