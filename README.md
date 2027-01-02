# Galeon

**Private payments for everyone.** Receive privately. Send privately. Prove what you need.

Galeon protects both sides of a payment: who receives and where the money goes next, with compliance built in.

> **Status (January 2027).** Prototype. The first vault of the 2027 design is on Base Sepolia, a test network, with test money only ([deployment record](docs/deployments/base-sepolia-v1.json)). Its app is at [app.galeonprotocol.org](https://app.galeonprotocol.org). The rest of the [design](docs/decisions/0001-2027-architecture.md), with Base as its primary network, is only partly built. The 2025 prototype is kept at the tag [`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1) and is no longer on `main`. Its contracts remain deployed on Mantle mainnet, unmaintained and unaudited, and nothing will be migrated from them. The hosted backend is paused. **Galeon's code has not been audited.** Website: [galeonprotocol.org](https://www.galeonprotocol.org).

## Overview

On-chain payments are public by default. Galeon makes them private.

**Receiving?** Payers send to one-time stealth addresses, so payments are not publicly linked to your main wallet.

**Sending?** Withdraw through the Privacy Pool: zero-knowledge proofs break the on-chain link between your deposit and your withdrawal.

**Need compliance?** Generate Shipwreck reports to prove specific transactions without exposing your full history.

Galeon gives users financial privacy without sacrificing compliance — whether for humanitarian cash transfers, personal payments, or organisational disbursements.

### Key Features

- **Receive Privately**: Funds go to one-time stealth addresses that are not publicly linked to your main wallet
- **Send Privately**: A privacy pool with zero-knowledge proofs reduces linkability between deposit and withdrawal (built upon 0xbow)
- **Port System**: Create named payment endpoints ("Donations", "Invoices") with unique keys
- **Shipwreck**: Generate compliance reports to prove specific transactions when needed
- **On-Chain Receipts**: Anchor payment metadata for verifiable records
- **EVM networks**: The 2025 prototype ran on Mantle; the 2027 design uses Base first and is meant to run on other EVM networks

## Architecture

![Galeon 2027 architecture: the wallet on the phone holds every key and builds proofs; open-source relayer, ASP service and indexer run off-chain; the vault, keystore, payout adapter and governance run on Base.](docs/architecture-2027.svg)

This is the 2027 design. Of its new contracts, only the [first test vault](./packages/protocol-contracts) is written. It is on a test network, for test money only. Nothing in the design is audited. The 2025 prototype, kept at the tag [`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1), differs from it.

- **On the phone:** one recovery phrase derives every key. Notes, history and proofs never leave the device.
- **Off-chain services:** the relayer, the association set provider (ASP) service and the indexer are open source and self-hostable, and rebuild their state from public chain data. None of them holds user keys or note data.
- **On-chain:** a vault holds pooled USDC and verifies proofs for the [Privacy Pools v2](https://github.com/0xbow-io) circuit logic, moved to the BLS12-381 curve. The first test vault can be upgraded, and whoever holds that power could take all the money in it. The first release, with a small volume, is meant to have upgrades too, after a public wait. Vaults after that are meant to have none: a new proof system means a new vault, and users move when they choose.
- **Exits:** a public exit returns funds to the owner without the relayer or the ASP service. It needs a valid proof, and a temporary pause can delay it. If proofs are switched off for good, owners can exit without one.

### Repository layout

```
galeon/
├── apps/
│   ├── app/                 # Recipient app in Spanish and English, for a test vault
│   ├── relay/               # Sends people's calls to the test vault, with the gas sponsored
│   └── site/                # Public site (galeonprotocol.org)
├── packages/
│   ├── wallet-core/         # Wallet logic for the 2027 vault: keys, notes, scan and restore
│   ├── circuits/            # Circuits on BLS12-381 and throwaway test keys
│   ├── stealth/             # Stealth address cryptography (EIP-5564/6538), from the prototype
│   ├── protocol-contracts/  # Independent workspace for the new contracts
│   ├── vault-abi/           # Generated ABI of the first test vault
│   ├── eslint-config/       # Shared ESLint configuration
│   └── 0xbow/               # Upstream submodule, kept uninitialized
├── research/2027/           # Feasibility runs behind the decision record
├── docs/                    # Decision records, layout, launch guide, QA plan, litepaper, dependencies
└── scripts/                 # CI and repository checks
```

[docs/architecture.md](docs/architecture.md) describes the target layout for the 2027 build, including the folders that come later.

The 2025 prototype (web app, API, indexer, contracts and pool SDK) is at the tag [`mantle-legacy-v1`](https://github.com/galeonprotocol/galeon/releases/tag/mantle-legacy-v1), with its deployment addresses and docs.

## Quick Start

### Prerequisites

- Node.js 26 (current LTS, see `.nvmrc`)
- pnpm 12 (pinned in `packageManager`)

### Installation

```bash
git clone https://github.com/galeonprotocol/galeon.git
cd galeon
pnpm install
```

[CONTRIBUTING.md](CONTRIBUTING.md) describes the isolated checkout for contract work.

### Development

```bash
pnpm --filter @galeon/site dev  # Public site
```

### Build & Test

```bash
pnpm build        # Build all packages
pnpm typecheck    # TypeScript validation
pnpm lint         # ESLint check
pnpm test         # Run tests
```

## Packages

| Workspace                                           | Status                                      |
| --------------------------------------------------- | ------------------------------------------- |
| [Protocol contracts](./packages/protocol-contracts) | Independent implementation workspace        |
| [Vault ABI](./packages/vault-abi)                   | ABI of the first test vault, not audited    |
| [Wallet core](./packages/wallet-core)               | Prototype for the 2027 design, not reviewed |
| [Stealth](./packages/stealth)                       | ERC-5564 scheme 1, not audited              |
| [App](./apps/app)                                   | For a test network only, not reviewed       |
| [Relay](./apps/relay)                               | For a test network only, not audited        |
| [History service](./apps/history)                   | Built, not online or used by the app        |
| [Site](./apps/site)                                 | Public site                                 |
| `packages/eslint-config`                            | Shared tooling                              |

### [@galeon/stealth](./packages/stealth)

ERC-5564 scheme 1 stealth addresses, checked against 200 vectors from the
ScopeLift reference SDK. Spending and viewing keys are derived from a BIP-39
seed, on a path that is still a proposal pending review. See the
[package README](./packages/stealth/README.md).

## Tech Stack

| Layer    | Technology                                         |
| -------- | -------------------------------------------------- |
| Site     | Next.js 16, React 19, Tailwind v4                  |
| Crypto   | @noble/curves, @noble/hashes, @noble/ciphers, HPKE |
| Monorepo | Turborepo, pnpm workspaces                         |

## Security

- Spending keys are never stored; they are derived on demand.
- Report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the checkout, commit rules, checks and review. Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## License

New Galeon software is licensed under [GPL-3.0-or-later](LICENSE). Code published
before 2027 keeps its MIT license, the 2025 prototype at the tag keeps the licenses
it was published with, and documentation is CC BY 4.0. See [LICENSING.md](LICENSING.md)
for the full breakdown.

## What Galeon Is

Open-source, privacy-preserving payment infrastructure. Users receive at stealth addresses, withdraw through a ZK Privacy Pool, and generate compliance reports (Shipwreck) when needed. The Privacy Pool architecture is inherited from [0xbow](https://github.com/0xbow-io) (Apache-2.0). The upstream 0xbow contracts were audited by third parties; Galeon's modifications and additions have not been audited.

**Use cases:** private payments, cash transfers, organisational disbursements.

**Sustainability:** we plan to test paid implementation, hosting and support for organisations. Production fees are not set.

**Roadmap (planned):**

1. New USDC vault contracts, around the Privacy Pools v2 circuit logic on the BLS12-381 curve. The first is on a test network
2. A wallet that runs on low-end devices, with one recovery phrase in Spanish and keys that stay on the device
3. Real deposit screening, replacing the prototype's automatic approval
4. A standalone verifier, so a recipient can prove one payment to someone they choose
5. An independent security and privacy review before any real funds
6. A second EVM network; Celo is our next choice after Base

## Team

**Mateo Daza** — Full Stack & Web3 Engineer

- 7+ years experience
- Lead Frontend at Asymmetry Finance (DeFi)
- 4+ years at Giveth (decentralized donations)
- Co-founder of Ethereum Colombia
- [GitHub](https://github.com/mateodaza) · [LinkedIn](https://linkedin.com/in/mateo-daza-448469170)

**Carlos Quintero** — Backend Engineer

- 8+ years experience
- Backend engineer at Giveth
- Previously at Koombea (fintech, e-commerce)
- Co-founder of Ethereum Colombia
- [GitHub](https://github.com/CarlosQ96) · [LinkedIn](https://linkedin.com/in/carlos-quintero-076a36153)
