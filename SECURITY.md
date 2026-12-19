# Security policy

## Status

Galeon is under active development and has not been audited. The code on `main` is early work on the 2027 design. The 2025 prototype is kept at the tag `mantle-legacy-v1` and is not maintained. Do not use it to hold funds you cannot afford to lose.

## Reporting a vulnerability

Please report security problems privately. Do not open a public issue, discussion or pull request.

- **Preferred:** use the **Security** tab of this repository and click **Report a vulnerability**. Only the maintainers can see the report.
- **Alternative:** email hello@galeon.finance with "Security" in the subject.

Include what you found, where (file, contract or service, and commit), how to reproduce it and the impact you expect. A proof of concept on a local network or testnet helps. Do not test against other people's funds or accounts.

## What happens next

- We acknowledge your report within 5 working days.
- We confirm whether it is a valid issue, agree a fix and a disclosure date with you, and keep you updated until it is resolved.
- We publish an advisory once a fix is available, and credit you if you want to be named.

We do not run a bug bounty at the moment.

## Scope

In scope: the contracts, packages and apps in this repository, including the 2025 prototype at the tag `mantle-legacy-v1`.

Galeon's privacy pool builds on 0xbow's Privacy Pools. If the problem is in 0xbow's upstream code, please report it to 0xbow as well.
