# Issues

Security concerns never go in a public issue. Use [SECURITY.md](../../../../SECURITY.md).

## Pattern

Use the matching [form](../../../../.github/ISSUE_TEMPLATE). One issue covers one
problem or one deliverable.

The title says what is wrong or what will exist, so it makes sense in a list.

- **Bug:** the version or commit, the steps, then what you expected and what
  happened. Paste the exact error. If you suspect a cause, label it as a guess.
- **Work item:** the outcome in one or two sentences, then "Done when" with a
  result another contributor can check. Link what it depends on, if anything.
- **Decision:** the question first, then the options with their costs, then the
  proposal. Say what evidence would change it.

When the status changes, replace the old dated line. GitHub keeps the edit history.

## Length

Up to 150 words, not counting logs or code. A decision can take 300.

## Example

The bug and the commit are invented.

Before:

> **Title:** Improve receipt handling
>
> Receipts are currently not working as expected in some cases, which
> significantly impacts the user experience. We should investigate the root cause
> and implement a comprehensive solution.

After:

> **Title:** Receipt export fails when the memo is empty
>
> Web app at commit `abc1234`.
>
> 1. Create a payment with no memo.
> 2. Open the receipt and choose Export.
>
> Expected a PDF with a blank memo. The page shows
> `TypeError: Cannot read properties of null` and nothing downloads.
>
> Payments with a memo export correctly, so the null memo is probably the cause.
