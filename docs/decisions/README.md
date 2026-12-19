# Decision records

Each file here records one technical decision: the constraint, the options with
their evidence, the choice and its consequences. Start from the
[template](template.md) and follow the steps in
[CONTRIBUTING.md](../../CONTRIBUTING.md#decisions-and-releases).

## How a record is prepared

A record usually rests on:

- measurements on phones and emulators, with the scripts published in
  [`research/2027`](../../research/2027/README.md) once the maintainers approve
  them;
- a claim ledger that ties each claim to a primary source, such as a spec,
  paper, repository, audit or on-chain data;
- review passes that try to break the leading option before it is proposed.

The maintainers take and approve every decision.

## Changing a record

From 19 Dec 2026, an accepted record is only edited to fix wording. A real change gets a new
record that supersedes the old one, and each links to the other, so the history
of a decision stays readable.
