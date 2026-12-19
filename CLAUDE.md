# Galeon

Open-source privacy protocol: EIP-5564 stealth addresses, privacy pools and selective disclosure. Started at the Mantle Hackathon 2025. The 2025 prototype (web app, API, indexer, contracts, pool SDK) is kept at the tag `mantle-legacy-v1` and is no longer on `main`; its contracts stay deployed on Mantle, unmaintained and unaudited. `main` holds the 2027 work and the public site.

## Structure

- `apps/site` - Public site (galeonprotocol.org). No wallet code.
- `packages/wallet-core` - Wallet logic for the 2027 vault (keys, notes, scan, restore on BLS12-381)
- `packages/stealth` - ERC-5564 scheme 1 stealth address library, keys from a BIP-39 seed
- `packages/protocol-contracts` - Clean-room contract workspace (designated contract author only)
- `packages/0xbow` - Upstream submodule, kept uninitialized
- `packages/eslint-config` - Shared ESLint configuration
- `research/2027` - Feasibility runs behind the decision record
- `docs/decisions` - Decision records; `0001-2027-architecture.md` is the 2027 design
- `docs/architecture.md` - Target 2027 layout, including planned folders

Clean-room boundary: never open, read, search or list `packages/protocol-contracts` (designated contract author only) or `packages/0xbow` (keep it uninitialized), and never write contract code outside that workspace. See `AGENTS.md`.

## Critical Files

- `galeon-hackathon-plan.md` - **DO NOT MODIFY** unless explicitly requested
- `packages/*/PROGRESS.md` - Package-specific progress (update on major milestones)

## Repository and Ops

- Repo lives at `github.com/galeonprotocol/galeon` (moved from `mateodaza/galeon`, 21 Nov 2026). Push access: Mateo and Carlos only.
- This repo stays **public**. Security-sensitive work (unfixed vulnerabilities, review findings before fixes) stays private until fixed.
- All non-code work (grant status, deadlines, decisions, contracts, money rules) lives in the private repo `galeonprotocol/galeon-ops` (local: `../galeon-ops`). Read its `CLAUDE.md`, `STATUS.md` and `DEADLINES.md` before planning work, and record decisions there, not here. Never copy private ops content into this public repo.
- Technical work is tracked here (issues, PRs, public project board); ops tasks are tracked in `galeon-ops`.
- Vercel (`galeon-web`) is connected to this repo and builds the public site from `apps/site`. Railway is not connected: the 2025 backend it hosted is no longer on `main`. Don't reconnect it without explicit approval.

## Sensitive-content review before every push (mandatory)

Everything pushed here is public, including PR descriptions, commit messages and old commits on a branch. Before any `git push`, `gh pr create` or `gh pr edit`, review every added or changed line (`git diff origin/main...HEAD` plus the PR text) and block the push if it contains:

- **Funder identity or contract terms:** the funder's name or identifying details (staff, venues, events, partner company), contract or workplan text, clause numbers, approval/publicity/naming rules, contractual deadlines. Say "the grant" or "the funder". Allowed: milestone codes (for example `M1A2`) with a short deliverable title, and our own target dates, as used on the public project board.
- **Company money:** grant amounts, budgets, pay, review-budget lines, price exposure. Public market figures are fine.
- **Unfixed security issues:** any description, hint or pointer to a vulnerability in our code or a third party's deployed code that is not yet fixed or publicly disclosed. Remove the surrounding context too, and leave no marker or numbering gap that shows something was cut.
- **Personal data, secrets, private paths:** personal info, keys or tokens, references to files in the private ops repo.

Keyword search is not enough: for content copied from `galeon-ops` or written from private context, have the full text read by a reviewer (an agent that reads every line) before publishing. If something sensitive was already pushed, take it off the branch (force-push without it) before fixing it in a new commit, and tell Mateo. The pre-push hook only blocks file types; it does not replace this review.

## Writing

Before writing or editing a PR, issue, review comment, commit message, board card, doc or post, use [galeon-writing](.claude/skills/galeon-writing/SKILL.md).

## Commands

```bash
pnpm dev              # Start all in dev mode
pnpm build            # Build all
pnpm typecheck        # TypeScript check
pnpm test             # Run tests
pnpm --filter @galeon/site dev # Public site only
```

## Code Standards

- **Files**: <300 LOC target, 1000 max
- **Functions**: <50 LOC
- **No `any`**: Use strict TypeScript
- **DRY**: Shared crypto logic in `packages/wallet-core` and `packages/stealth`

## Naming

| Type      | Style           | Example              |
| --------- | --------------- | -------------------- |
| Files     | kebab-case      | `stealth-service.ts` |
| Types     | PascalCase      | `StealthKeys`        |
| Functions | camelCase       | `derivePortKeys`     |
| Constants | SCREAMING_SNAKE | `SCHEME_ID`          |
| DB tables | snake_case      | `ports`              |

## Security

- NEVER commit secrets
- NEVER store spending keys (derive on-demand)
- Validate all user input at API boundaries

## Stack

Public site: Next.js 16, React 19, Tailwind v4
Wallet core: TypeScript, BLS12-381, HPKE, Vitest
Contracts: `packages/protocol-contracts`; toolchain choices need explicit approval (see `AGENTS.md`)
Crypto: @noble/curves 2, @noble/hashes 2, @noble/ciphers 2
