# Recipient app progress

## Done

- Create a wallet, receive a payment and send all or part of it. Tested against a vault double that verifies every proof, over RPC.
- Nothing is simulated in the published build. It stops without a vault, if the chain in the file isn't a named test chain, and if code of the tests gets in.
- Withdrawals survive a lost answer, no connection, a payment that waits for approval and a stale proof.
- Generated withdrawals over a vault that drops, delays and reorders answers. In those runs, what left the vault matches what the app said.
- Public returns by anyone are read, through the vault's `PublicReturn` event.
- A person can take a payment back in the open, from their own account and paying their own gas. It follows the rules of a withdrawal for lost answers. Tested with real proofs and signed transactions, against the vault double.
- The screens say "send". The review says what others will see, with the most other payments that could be behind it, counted on the device. On a test network it adds that this hides nobody yet. The open exit has the same card, with everything marked as public.
- A warning, once, before sending the same amount as a payment received, or everything after a single payment. It suggests a round amount if more payments could be behind that one.
- A short answer on where to find an address. The sample address is gone, because nobody could take out what was sent to it.
- Received payments under 1 USDC stay out of withdrawals until the person adds them.
- The circuit files download in the background once the wallet is created, and stay on the device for the next visit. The browser test checks that nothing else is stored.
- The approved design in `src/ui`, for phones and computers, in Spanish and English. It follows the language of the device, and every screen has the switch.
- One sky behind every screen: the balance is at night, where nobody sees it, and a withdrawal comes out into the day, where the amount and the address show. Help says so in words, and links to the site in its own tab. The engraving keeps one size on a phone and glides from screen to screen.
- The balance starts covered. A withdrawal goes through amount, address and review. Each screen repeats what is already decided, so there is no step indicator. It refuses the wallet's own address, the vault's and any registered Galeon account. It asks again before it repeats an address this wallet sent to, which it finds in its history. Mixed-case addresses must match their ERC-55 checksum.
- Tried on a Galaxy A07 with Chrome 159: three withdrawals took 9.4 to 9.9 seconds with the simulated vault, the sky moves at 90 frames a second, and the field and the main button stay above the keyboard, also with large text.
- A first pass for screen readers, from what Chrome and Safari on an iPhone simulator pass on to them: whole sentences, balances and problems that are said when they appear, and a focus that doesn't get lost. The browser test checks part of it, in Chrome.
- Every wait shows progress. The ink that fills the engraving follows the usual time, not the proof.
- arkworks on an isolated page, with a run through the real screens in Chrome.
- A deployed vault over RPC: events, summary, key registration, withdrawal and a sender interface. Tested against a double with real proofs and signatures.
- Calls go through the relay of `apps/relay`. Tested against the relay's own server on a local chain, with repeated calls, lost answers, reverts and expired calls.
- Reads are tied to one block by its hash, and only a finalized block ends a withdrawal whose answer was lost. Tested against a node that changes branch, mixes blocks, answers without end and swaps keys.
- The encoding of the test vault, in `src/chain/galeon-vault.ts`, from the ABI in `packages/vault-abi`. Tested against viem and the shared vectors, valid and altered, and in the whole flow against a double with the same ABI.
- New payments and new wallets stop when the vault runs a release that the app doesn't know. Reading and withdrawing go on.
- A script for the organisation's side of a test network.
- The folder for the host, with its headers, the app and the list of approvals. Tested in Chrome on a local server that applies those headers, and online on Vercel.
- One command writes a deployed vault into `src/chain/deployment.ts`, from the public record of its deployment.
- A CI job with the published test keys of `packages/circuits`, the ones the vault verifies with.

- Online at [app.galeonprotocol.org](https://app.galeonprotocol.org) since 2 January 2027, with the first test vault. That day the whole flow passed on a Galaxy A07: a wallet in 5 seconds, a payment of 5 USDC, and private withdrawals of 2 and 3 USDC in 18 and 14 seconds. 14 and 10 of those were the proof. The person paid no gas.

## Not done

- No automated test runs the contract's own code.
- The vault's `paused` and `switchedOff` flags aren't read. The first vault never sets them.
- A public return through the relay. The person's address needs ETH, which people don't have.
- Moving money out of the person's own address. The app can't, so what a public return puts there is lost when the page closes.
- Restore.
- The app doesn't say so when the approvals list is missing or behind the vault. Everyone's money shows as waiting, so it also happens for a moment after each `approve`, until the new list is online.
- The count of other payments is a ceiling. It doesn't take out payments of the same person, ones that left already, or those that the time rules out.
- There is no warning for sending right after a payment arrives. Only the help says that it is a clue.
- A Galeon account that registered after the last read is refused when the person presses send, and not while they type.
- A withdrawal of several payments goes to one address, so those transfers can be linked.
- A first read asks for the logs one piece after another. With 10,000 blocks in each, that is some 43 requests for each day since the vault was deployed on Base, which has a block every 0.2 seconds. In about ten days it won't fit in the two minutes a read has. The next read carries on, but the app says meanwhile that there is no connection.
- Every refresh opens all the envelopes again.
- An address written all in one case has no checksum, so only its length is checked.
- The app can't tell whether an address belongs to another wallet of the same person. It only knows its own and the ones it sent to.
- The language and the covered balance aren't remembered, because nothing about the person is stored.
- Several accounts for one person, a dark mode and the screen with the recovery phrase.
- The progress doesn't say how far a proof is, because the prover doesn't report it. A proof can't be cancelled either.
- Android may close the page in the background, and that ends the wallet.
- The times with the circuit files on the device aren't measured on the reference phone, [#94](https://github.com/galeonprotocol/galeon/issues/94).
- The main script is 1.25 MB, 560 KB compressed.
- No security review, and no test with recipients or with someone who uses a screen reader every day. TalkBack and VoiceOver haven't been heard on a phone either.

## Next

- Try the design with recipients, and with TalkBack on the reference phone.
- Keys with a public setup record, [#92](https://github.com/galeonprotocol/galeon/issues/92). The test keys are a download that expires after 90 days.
- Faster first reads, before they outgrow the two minutes.
- The run on mobile data, with the download time.
- Restore and receive links.
