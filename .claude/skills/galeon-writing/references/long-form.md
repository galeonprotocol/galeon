# Docs, posts and social

Galeon is the speaker: use "we" or "Galeon". Explain what it is, why it matters
and how it works, then end with one clear next step, such as a link to try, read
or comment on.

For the site, posts, announcements and presentations, follow [voice.md](voice.md), then
check the draft against [patterns.md](patterns.md).

Check the current status in the [README](../../../../README.md) before
describing what Galeon does. Keep the prototype, the proposed design and shipped
work apart. Don't invent users, quotes or scenes. If you use a hypothetical
person to explain something, say it is an example.

Posts and user guides can be in Spanish when the readers need it. Use natural Colombian Spanish
written from scratch, with "dinero" and not "plata".

## Pattern by type

- **README or guide:** what the thing is, then the shortest working path, then
  details. Run every command you publish.
- **Decision record:** use the [template](../../../../docs/decisions/template.md).
  Give the rejected options a fair hearing and link the evidence.
- **Blog post:** open with the concrete problem or the news. One idea per
  section. Explain a technical term the first time it appears, and put limits
  next to the claim they limit.
- **Social post:** one point and one link. It must make sense without the link.
  No thread unless each post adds something.

## Length

| Type            | Limit                                    |
| --------------- | ---------------------------------------- |
| Blog post       | 900 words                                |
| Decision record | 2,000 words, data in an annex            |
| Social post     | 280 characters on X, 120 words elsewhere |
| README or guide | As short as the task allows              |

## Example

A blog opening. The status comes from the README, December 2026.

Before:

> In a world where every transaction is exposed, privacy has never been more
> important. Galeon isn't just another protocol, it's a movement. Seamless,
> secure and compliant, it empowers everyone to take back control.

After:

> If you publish a wallet address to get paid, anyone can look up its balance and
> every payment it has received. With Galeon, each payment goes to a new one-time
> address, so it isn't publicly linked to your main wallet.
>
> Galeon is a research prototype. Its code has not been audited and the hosted
> backend is paused, so please don't send real money through it. You can read the
> code and run it locally from the repository.
