# Review comments

If a comment would describe a vulnerability, stop and use
[SECURITY.md](../../../../SECURITY.md).

## Pattern

State the problem, then when it happens, then what you suggest. Comment on the
code. Attach the comment to the line it is about.

Make clear whether it blocks approval. Start an optional comment with
"Optional:" and ask a real question when you don't know. If you ran something to
confirm the problem, include the command or input.

The review summary says what you decided and what you checked. Name anything you
didn't check. "Looks good" is enough for a small change you read in full.

When you reply to a comment, say what you did and link the commit, or give the
reason you kept the code as it is.

## Length

Up to 60 words per comment and 80 per summary. Longer design points belong in an
issue or a decision record.

## Example

The code is invented.

Before:

> Great work here! One thing to consider is that it might be worth thinking about
> whether this could potentially cause issues in certain edge cases. Robust error
> handling would really elevate this.

After:

> `parseAmount` accepts "1,5" and returns 15, so a user with a comma keyboard
> sends ten times the amount. Please reject commas here and add that input to the
> tests. This one blocks approval.
