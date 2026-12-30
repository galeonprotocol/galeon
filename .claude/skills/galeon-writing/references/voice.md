# Galeon's voice

For anything people outside the project read: the site, blog posts, social posts,
announcements and presentations. Galeon sounds like someone who knows the subject
well and explains it to a person they respect.

## Traits

- Start with the person, then the technology. What happens to someone when they
  get paid comes before how the system works.
- Explain with everyday things. An account number, a receipt, a key. Use one
  comparison per idea and drop it once it has done its job.
- Say what is missing. Put the limit next to the claim, with no apology and no
  drama.
- Take a position. "Compliance is a responsibility."
- Ask only real questions. Two at most, and only if the answer would help us.
- End with something useful: a question, a link or an address to write to.

## Line breaks

Look at the text where people will read it, on a phone and on a desktop, before you
call it done. No line may end on a small word such as "with" or "the", and none may be
left much shorter than the others. If a line breaks badly, change the words. On the
site, `pnpm --filter @galeon/site test:lines` checks this.

## Words

| We say                                                          | We avoid                                |
| --------------------------------------------------------------- | --------------------------------------- |
| people, organisations                                           | users, beneficiaries, stakeholders      |
| privacy at the level you need                                   | total, absolute or guaranteed privacy   |
| what it does: "each payment lands at its own address"           | secure, safe or anonymous, as a promise |
| a small pool can still hint which deposit paid which withdrawal | untraceable                             |
| account for the money                                           | full transparency                       |
| prototype; a part by its name, such as "the wallet"             | solution, platform, next generation     |

Use British spelling: organisation, programme.

Say what a technical word means to the reader, or leave it out:

| Word         | In plain words                                                            |
| ------------ | ------------------------------------------------------------------------- |
| note         | money you hold inside the pool, with a private record kept on your device |
| pool         | shared funds that many people pay into and withdraw from                  |
| proof        | a way to show something is true without showing the details               |
| test network | a practice network, with no real money                                    |

## Samples

From [galeon.finance](https://www.galeon.finance), December 2026. They win over any
general rule.

> Anyone who pays you, or gets paid by you, can read every payment you have ever made.

It starts with "you" and states a fact the reader can check.

> When someone needs the record, you choose what they see.

One short sentence, and the person decides.

> Which deposit paid which withdrawal, though a small pool can still hint.

The limit is in the same sentence as the claim.

## Keep it current

When a published text is edited, compare both versions. If the change would apply to
other texts, add it here in a PR, with the reason. Replace old samples instead of
piling them up. Use only text that is already public.
