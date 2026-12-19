# Agent instructions

## Repository

`main` holds the 2027 work and the public site: `apps/site` (public site), `packages/wallet-core`, `packages/stealth`, `packages/protocol-contracts` (clean-room contract workspace), `packages/eslint-config`, `research/2027` and the decision records in `docs/decisions`. [docs/architecture.md](docs/architecture.md) describes the target layout. The 2025 Mantle prototype is kept at the tag `mantle-legacy-v1` and is not maintained.

## Public work only

- Keep public issues, changes and decisions technical. Never import private material. Omit identities, agreements, financial details, internal schedules and local paths. A public milestone code is enough.
- Keep secrets, spending keys, personal data and undisclosed security concerns out of files, fixtures, logs, messages and attachments. Use [SECURITY.md](SECURITY.md) for private reporting.
- Review every changed line, every outgoing commit and message, and the proposed public text before publication. Get a second full read for work informed by private context. Scanners supplement that review.
- Stop if exposure is suspected. Alert the maintainers privately and coordinate containment before publishing anything further.
- Use the configured human author and committer. No co-author trailers or tool credits. Obtain explicit authorization before publishing, changing repository settings or reconnecting services.

## Independent implementation

- Clean-room boundary: never open, read, search or list `packages/protocol-contracts` or `packages/0xbow` unless you are the designated contract author working in the isolated checkout. Both stay where they are.
- Follow the isolated checkout in [CONTRIBUTING.md](CONTRIBUTING.md). Keep the upstream submodule uninitialized. Never inspect upstream contracts, design material, SDK commentary on contract behavior or prototype code for a new implementation.
- Only the designated contract author may write contract code, including interfaces, tests and stubs. Use a fresh, restricted session with approved inputs only. If exposed to other material, stop and report it privately.
- Check provenance for authored files. Keep generated exports reproducible. Use real proofs on value paths, including negative tests. Never reuse prototype deployments or artifacts.
- Follow [LICENSING.md](LICENSING.md). Keep toolchain choices open until explicitly approved.

## Working conventions

- Before writing or editing a PR, issue, review comment, commit message, board card, doc or post, read [galeon-writing](.claude/skills/galeon-writing/SKILL.md).
- Follow [CONTRIBUTING.md](CONTRIBUTING.md) for checks and review. Preserve the original hackathon plan unless explicitly asked to edit it. Update relevant progress files for major milestones.
- Aim for fewer than 300 lines per source file, maximum 1,000. Keep functions under 50 lines. Use strict TypeScript without `any`. Reuse reviewed shared logic and validate external input at each boundary. Derive spending keys on demand.
- Use kebab-case filenames, PascalCase types, camelCase functions, SCREAMING_SNAKE_CASE constants and snake_case database tables. Respect framework conventions.
