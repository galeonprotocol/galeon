# 0003 — Settings and upgrades of the vaults

- Status: **Accepted** on 30 Dec 2026 in [#111](https://github.com/galeonprotocol/galeon/pull/111)
- Date: 29 Dec 2026
- Issue: [#27](https://github.com/galeonprotocol/galeon/issues/27)
- Supersedes: in [0001](0001-2027-architecture.md), decision 2, the rules that no vault can be upgraded and that no role can add a verifier or move funds, and in decision 6 that a vault's operations are fixed when it is deployed. The rest of 0001 stays

## Context

0001 says that no vault can be upgraded, not even on testnet. A mistake in the code would then need a new vault. Everyone would register again, and money could stay locked in the old one. That is the most likely early on, when the code is new.

An upgrade has a price: whoever can change the code can take the money. That is acceptable with test money, and with a small volume and clear notice. It isn't for a vault that many people depend on.

## Options

- **No upgrades and fixed settings, as in 0001.** Nobody can change the rules. A wrong setting or a bug can only be left behind.
- **Settings that change within limits.** This covers a cap or a lost key. It can't fix a bug.
- **Code that can be upgraded.** This fixes bugs and keeps the address, so existing notes still open. The upgrade power has to be trusted.
- **A new vault each time.** Nobody has to be trusted, but people must move, and it can't free money that is stuck.

## Decision

1. **Which vaults:**

   |                             | Change settings | Change code             |
   | --------------------------- | --------------- | ----------------------- |
   | Test network                | Yes             | Yes, without a wait     |
   | First release, small volume | Yes             | Yes, with a public wait |
   | Later vaults                | Yes             | No                      |

2. **Settings and upgrades are separate powers.** One role changes settings and another upgrades. Giving up the upgrade power leaves the settings working.
3. **Four settings:** the total cap, the largest deposit, the approvals publisher and its encryption key. Both amounts have a maximum fixed at deployment. No setting can block a public return.
4. **An upgrade never changes** the address, token, `configId`, `version`, deployment block, verifiers, hash contracts or the maximum for the settings. The vault refuses one that does, while its running code is honest. An upgrade may add an operation that works with the same verifiers, hashes and notes. A new circuit, verifier, hash or note format still means a new vault. No release may let an owner register a second nullifying key.
5. **The proxy is OpenZeppelin's** `ERC1967Proxy` with `UUPSUpgradeable`, release 5.6.1. With that type, the vault's own code compares the fixed values in every upgrade.

## Consequences

- **The upgrade role could take all the money in a vault that can be upgraded.** The comparison stops mistakes, not a dishonest group. The role belongs to a group of signers, and the app says so before the first deposit of real money. On the test network, where the money is only for testing, one account can hold both roles.
- The settings role can't take money. It can stop private withdrawals through the approvals publisher, and public returns still work.
- The address of the current code, its release number, the settings and the holders of each role can be read. Every change leaves an event while the running code is honest.
- Checking the code at the vault's address is no longer enough, because that is only the proxy. Apps have to check the current code too.
- Before the first release with real money, a new decision sets the length of the wait, who can cancel an upgrade, when the upgrade power ends and the size of the cap. The off switch for proofs and the exit without proofs of 0001 also have to be built and tested by then. The first test vault has neither. An audit covers both and the upgrade path.

We reopen this if an upgrade changes something it shouldn't, or if the wait proves too short for people to leave.
