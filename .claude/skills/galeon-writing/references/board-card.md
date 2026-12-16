# Board cards

The [roadmap board](https://github.com/orgs/galeonprotocol/projects/1) is public.
Anyone should be able to read a card and tell what it delivers and where it stands.

## Pattern

- **Title:** milestone code and deliverable, as in "M1A2 – Interface document for
  contracts, wallet and circuits".
- **First line:** what will exist when the card is done. Add "Done when" if the
  deliverable alone doesn't make that clear.
- **Status:** one dated line with what is finished and what is left. Replace it
  at each update. Add a target only if the team has set one.
- **Evidence:** links to the PR, file or run. Link to a commit when the content
  may change.

Leave Evidence out until there is something to link. Move a card to Done only
when a link proves it.

## Length

Up to 60 words, not counting links.

## Example

The card and its status are invented.

Before:

> **Title:** M0A0 – Docs improvements
>
> Great progress this week! Ana and Luis have been working hard on the setup guide
> and things are nearly there. Next steps as discussed.

After:

> **Title:** M0A0 – Setup guide for the indexer
>
> A new contributor can run the indexer locally from the guide alone.
>
> **5 Jan 2027:** the guide covers install and configuration. The section on
> resetting the database is left, and the guide has not been tested on a clean
> machine.
