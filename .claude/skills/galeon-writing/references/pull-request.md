# Pull requests

## Pattern

The title is a Conventional Commit header. It names the result.

Open the description with one or two sentences on what changed, then why. Link
the public issue or milestone if there is one. If something is left out on
purpose, or needs a closer look, say so in a sentence.

When the PR has several separate changes, put them in a short list, one line
each, so a reviewer can check them one by one. Don't pack them into paragraphs.
A single change needs no list.

Then fill in the [template](../../../../.github/pull_request_template.md). Put
the command and its result beside each check, and tick it only once it is done.
When a check doesn't apply, write "Not applicable" with the reason in a few
words. Delete the provenance section if no contract file changed.

Update the description when the PR changes. It should describe the final
version, with no history of earlier drafts.

## Length

Up to 150 words before the checks. A small PR needs two or three sentences. If
150 words can't cover it, consider splitting the PR.

## Example

The change, issue number and results are invented. The public content section is
left out here, but a real PR keeps it.

Before:

> This PR introduces a robust improvement to our scanning flow. It's not just a
> bug fix, it's a foundation for reliability. Key changes:
>
> - **Scanner:** updated the scanner to handle empty ranges
> - **Tests:** added comprehensive tests
> - **Reliability:** improved overall reliability
>
> All tests pass.

After:

> The scanner now returns an empty list when a block range has no announcements.
> Before, it threw, so a new wallet showed an error instead of a zero balance.
> Fixes #123.
>
> Ranges above the RPC provider's limit still fail. That needs a separate change.
>
> ## Checks
>
> - [x] Checks run: `pnpm --filter @galeon/stealth test`, 48 passed. API tests not run locally because they need Postgres.
> - [x] Line coverage: stealth went from 77.8% to 78.1%.
> - [x] Real proofs: Not applicable, no proof or value path changed.
