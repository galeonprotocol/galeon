---
name: galeon-writing
description: Galeon's writing guide. Use it when writing or editing a pull request title or description, issue, review comment, commit message, project board card, README or other doc, decision record, blog post or social post for Galeon. Also use it to check a draft before publishing, or to fix a text that sounds generic or AI-written.
---

# Writing for Galeon

This guide is for anyone who writes for Galeon, by hand or with a tool. It gives
every PR, issue, comment and doc the same structure, length and tone, so readers
know where to look whoever wrote it.

Technical work is in English: PRs, issues, review comments, commits, board
cards, decision records, code comments and technical docs.

## Pick the format

Read the matching file before drafting. Each one has a pattern, a length limit
and an example.

| Writing                                        | Read                                              |
| ---------------------------------------------- | ------------------------------------------------- |
| Pull request title or description              | [pull-request.md](references/pull-request.md)     |
| Issue                                          | [issue.md](references/issue.md)                   |
| Review comment or review summary               | [review-comment.md](references/review-comment.md) |
| Card on the public board                       | [board-card.md](references/board-card.md)         |
| README, guide, decision record, blog or social | [long-form.md](references/long-form.md)           |
| Site copy and anything in Galeon's voice       | [voice.md](references/voice.md)                   |
| A text that sounds generic                     | [patterns.md](references/patterns.md)             |

For commit messages, follow [CONTRIBUTING.md](../../../CONTRIBUTING.md). The
header says what the commit does. Add a body only when the reason isn't obvious
from the diff, and wrap it at 100 characters because the commit hook checks it.

## Order

1. What changed, or what you need from the reader.
2. Why.
3. How it was checked, or how someone can check it.

Stop there. If something is needed from the reader, name the action.

## Self-contained

Write so that anyone can pick up the work cold.

- Give the context, what is needed, links to what it depends on, and how to know
  it's done.
- Link the public source of a decision. Don't write "as discussed" or refer to a
  private chat. If the source can't be public, state the technical reason alone.
- Don't say who does the work. Ownership lives in GitHub's assignee and reviewer
  fields, so the text stays true when it changes hands.
- Where a rule limits who can act, name the role, such as "the designated
  contract author".

## Facts

- Read the diff, the test output or the source before describing it. Memory of
  the work is not a source.
- Give every number a source: a command, a CI run, a file or a link. If you
  can't, remove the number.
- State limits where the claim is made. Say "prototype", "not reviewed",
  "not audited" or "not run" when that is the case.
- Keep planned work in the future tense, and don't describe a proposal as a
  decision.
- When you edit someone's text, keep their facts and their meaning. Ask about
  anything unclear instead of filling the gap.

## Style

- Use plain words and name the thing: the file, the command, the error.
- Link ideas by cause, with "because" and "so".
- Mix short and long sentences, and let paragraphs differ in length.
- Write prose when two sentences will do. Use a list for separate items and a
  heading when the reader will need to jump.
- Use bold rarely, for a date or a warning the reader must not miss.
- Say "low-end devices", never "low-cost phones".

Cut these when you see them:

- "It's not X, it's Y" and its variants. Say what it is.
- Grand openings. Start with the first fact.
- Lists padded to three. Two items are fine, and so is one.
- Strings of dashes. Use a comma or a full stop.
- A last sentence that repeats the text.
- Stock words: seamless, robust, leverage, unlock, empower.
- Notes about the writing itself, such as "this PR aims to".

## Check before publishing

Go in this order, because a well-written text with a wrong fact is still wrong.

1. **Facts.** Compare each claim and number with the diff or its source. Open
   every link. Confirm that each check you list was run on this version.
2. **Sensitive content.** Do the
   [review in CLAUDE.md](../../../CLAUDE.md#sensitive-content-review-before-every-push-mandatory)
   on the full text. It applies to issues, comments, cards and posts as well as
   pushes. Security concerns go through [SECURITY.md](../../../SECURITY.md),
   never a public issue or comment.
3. **Self-contained.** Look for names, "as discussed" and missing links. Someone
   new should know what is needed and when it is done.
4. **Style.** Read it once as someone who wasn't there. Cut what they don't need,
   then check the length limit.

Follow [AGENTS.md](../../../AGENTS.md) for who may publish, and leave out tool
credits, co-author lines and session links.
