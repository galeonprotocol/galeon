# Protocol contracts

Reserved for independent implementation. No compiler or framework has been selected.

## Start with an isolated checkout

```sh
git clone --no-recurse-submodules https://github.com/galeonprotocol/galeon.git galeon-clean
cd galeon-clean
git config --local submodule.recurse false
test ! -e packages/0xbow/.git
```

Keep the submodule uninitialized. Open only the clean checkout in the editor.
Start a fresh session with automatic context and repository indexing disabled.
A fresh clone does not undo prior exposure to restricted sources.

Only the designated contract author may implement contracts, including tests
and interfaces. Use only approved specifications, circuit sources, released
symbols and verification keys at the approved revision. Never consult upstream
contracts, their documentation, SDK commentary on their behavior, or prototype
implementations. Stop if a source is uncertain or a session has seen restricted
material. Independent review applies to every change.

Record each authored source in [PROVENANCE.md](PROVENANCE.md) before review.
Keep generated verifier exports outside the authored tree. Preserve their
exact bytes and record the generator, source key and output hashes in the
release manifest.

Run `node scripts/check-provenance.mjs` from the repository root. The checker
locates this package by its `galeonCleanRoom` marker. Keep exactly one marked
workspace when renaming it.
