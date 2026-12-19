@AGENTS.md

# Claude Code notes

[AGENTS.md](AGENTS.md) holds every project rule. This file adds only what is
specific to Claude Code.

- **Writing:** the [galeon-writing](.claude/skills/galeon-writing/SKILL.md)
  skill is the writing guide that AGENTS.md requires. Use it before any PR,
  issue, comment, commit message, card, doc or post.
- **Path rules:** `.claude/rules/` loads extra rules when you work in
  `apps/site` or `packages/stealth`.
- **Clean room:** [.claude/settings.json](.claude/settings.json) denies `Read`
  and `Edit` on `packages/protocol-contracts` and `packages/0xbow`, which also
  covers Glob, Grep and file commands in Bash, and denies any Bash command that
  names either folder. Don't work around a denial. The designated contract
  author opens the isolated checkout with `claude --setting-sources user,local`
  so these project rules don't apply there.
- **Hooks:** the repository uses git hooks (Husky), not Claude Code hooks. A
  hook failure means the commit or push is blocked; fix the cause, never skip
  the hook with `--no-verify`.
- **Worktrees:** agent worktrees go in `.claude/worktrees/`, which git ignores.
- **Local notes:** personal or private pointers go in `CLAUDE.local.md`, which
  git ignores, never in this file.
