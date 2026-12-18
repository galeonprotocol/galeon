# Galeon

Open-source privacy protocol: EIP-5564 stealth addresses, privacy pools and selective disclosure. Started at the Mantle Hackathon 2025.

## Critical Files

- `galeon-hackathon-plan.md` - **DO NOT MODIFY** unless explicitly requested
- `PROGRESS.md` - Global progress tracker (update on major milestones)
- `apps/*/PROGRESS.md` - App-specific progress
- `packages/*/PROGRESS.md` - Package-specific progress

## Repository and Ops

- Repo lives at `github.com/galeonprotocol/galeon` (moved from `mateodaza/galeon`, 21 Nov 2026). Push access: Mateo and Carlos only.
- This repo stays **public**. Security-sensitive work (unfixed vulnerabilities, review findings before fixes) stays private until fixed.
- All non-code work (grant status, deadlines, decisions, contracts, money rules) lives in the private repo `galeonprotocol/galeon-ops` (local: `../galeon-ops`). Read its `CLAUDE.md`, `STATUS.md` and `DEADLINES.md` before planning work, and record decisions there, not here. Never copy private ops content into this public repo.
- Technical work is tracked here (issues, PRs, public project board); ops tasks are tracked in `galeon-ops`.
- Vercel (`galeon-web`) is connected to this repo. Railway is intentionally **not** connected while production is stopped: reconnecting makes every push to `main` redeploy the worker and scheduler.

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
pnpm --filter web dev # Frontend only
pnpm --filter api dev # Backend only
```

## Code Standards

- **Files**: <300 LOC target, 1000 max
- **Functions**: <50 LOC
- **No `any`**: Use strict TypeScript
- **DRY**: Shared crypto logic in `packages/stealth`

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

Frontend: Next.js 16, React 19, Tailwind v4, wagmi v3
Backend: AdonisJS 6, Lucid ORM, Transmit SSE
Contracts: Solidity 0.8.24, Hardhat 2.28
Crypto: @noble/curves 2.0, @noble/hashes 2.0
