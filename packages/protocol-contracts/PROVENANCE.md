# Source provenance

Give every authored contract source a unique record. Put `Provenance: P-001`
in a comment within the first ten lines, substituting the record ID. Use a
public contributor handle, the creation date and public, versioned source
identifiers. Keep private references and contact details out of this record.
Update the row if the source list changes.

| ID    | Relative file           | Author    | Date (YYYY-MM-DD) | Approved sources and revisions                                                                                                                                                                                                                                                                              |
| ----- | ----------------------- | --------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P-001 | src/IGaleonVault.sol    | CarlosQ96 | 2026-12-28        | Requirements and rules for this vault, written by the contract author; issue #27; `docs/decisions/0002-first-vault-contracts.md`; app binding, PR #97 at `64aef2a0`; signal order, PR #96 at `a7b59f7b`; Groth16 BLS12-381 verifier template of snarkjs 0.8.0, for the proof layout only; EIP-712; EIP-2537 |
| P-002 | test/VaultAbi.t.sol     | CarlosQ96 | 2026-12-28        | P-001; P-003, for the hashes; sample values from the app's shared calls, PR #97 at `64aef2a0`; the cheatcodes of Foundry 1.11.0                                                                                                                                                                             |
| P-003 | scripts/abi-vectors.mjs | CarlosQ96 | 2026-12-28        | P-001; the same sample values as P-002; ethers 6.13.5, as the encoder                                                                                                                                                                                                                                       |
| P-004 | scripts/export-abi.mjs  | CarlosQ96 | 2026-12-28        | P-001; Foundry 1.11.0, whose `forge inspect` prints the ABI                                                                                                                                                                                                                                                 |

`abi/GaleonVault.json` is generated from P-001 by P-004 and has no record of its own. `abi/entries.txt`
is the reviewed list of its entries, written by hand from P-001.
