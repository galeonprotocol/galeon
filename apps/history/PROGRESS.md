# History service progress

## Done

- Follows one vault, seals pieces of 512 events from settled blocks and keeps a tail for the rest, with a full and a compact stream.
- Rebuilds the vault's state from its own files and compares it with the vault's summary before it publishes.
- Goes on after a restart, a reorganisation, a full disk, being killed while writing, and a node that stops or contradicts itself.
- Serves files over HTTP for any site, with no parameters, cookies or request logs, and a health check.
- A reader in `wallet-core` that checks every file, and the format described in the [README](README.md).
- Run by hand against the first test vault on Base Sepolia, reading only.

## Not done

- It isn't online, and the app doesn't use it.
- Reading amounts from the compact stream has had no cryptographic review, so no exported code does it.
- Nothing has been measured on a phone.
- No security review.

## Next

- Have the use of the compact stream reviewed, or leave it out.
- Measure the reader on the reference phone, then decide whether the app should use it.
