# Recipient app progress

## Done

- Create a wallet, receive a payment and withdraw all or part of it, against a simulated vault that verifies every proof.
- Withdrawals survive a lost answer, no connection, a payment that waits for approval and a stale proof.
- Plain screens in Spanish, apart from the logic. Every wait shows a moving bar, and creating and withdrawing also count the seconds.
- arkworks on an isolated page, with a run through the real screens in Chrome.
- A CI job with cached throwaway circuits and keys.

## Not done

- The final design and flow. `src/ui` is a stand-in.
- No contract. The simulated vault's rules and proof context are not a contract design.
- A withdrawal of several payments goes to one address, so those transfers can be linked.
- Addresses are checked for length only, not for their checksum.
- The bar doesn't say how far a proof is, because the prover doesn't report it. A proof can't be cancelled either.
- Circuit files are not kept by the app. Android may also close the page in the background, and that ends the wallet.
- The main script is 1.5 MB, 590 KB compressed.
- No security review, and no test with a screen reader or with recipients.

## Next

- The approved design in `src/ui`.
- Published circuits and keys, [#92](https://github.com/galeonprotocol/galeon/issues/92).
- The test vault, [#27](https://github.com/galeonprotocol/galeon/issues/27).
- Restore, receive links, English and the testnet.
