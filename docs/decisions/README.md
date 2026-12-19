# Decision records

Each file here records one technical decision: the constraint, the options with
their evidence, the choice and its consequences. Start from the
[template](template.md) and follow the steps in
[CONTRIBUTING.md](../../CONTRIBUTING.md#decisions-and-releases).

## How a record is prepared

AI agents do most of the research, measurement and drafting, under the
maintainers' direction. A record usually rests on:

- measurements on phones and emulators, with the scripts published in
  [`research/2027`](../../research/2027/README.md) once the maintainers approve
  them;
- a claim ledger that ties each claim to a primary source, such as a spec,
  paper, repository, audit or on-chain data;
- adversarial review passes, where a separate agent tries to break the leading
  option before it is proposed.

The maintainers take and approve every decision. An agent can propose a record
and argue for an option, but never accepts one.

## Changing a record

From 19 Dec 2026, an accepted record is only edited to fix wording. A real change gets a new
record that supersedes the old one, and each links to the other, so the history
of a decision stays readable.
