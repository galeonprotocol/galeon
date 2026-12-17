// SPDX-License-Identifier: GPL-3.0-or-later
// Prototype wallet core. The format is not final and has had no security review.
export { WalletError } from './errors.js'
export { MODULUS, FIELD_BYTES, NOTE_TAG, H, field } from './field.js'
export { type VaultConfig, MAX_VERSION, vaultConfig, domain, depositId } from './config.js'
export { type Language, phraseLanguage } from './phrase.js'
export {
  type Registration,
  type DeriveOptions,
  type BoundName,
  BOUNDS,
  bound,
  ownerPath,
  addressOf,
  deriveKeys,
  WalletKeys,
} from './keys.js'
export {
  type Note,
  type NoteSource,
  type DepositPlan,
  type Payout,
  NO_SOURCE,
  noteAddressHash,
  precommitment,
  commitment,
  nullifier,
  noteIds,
  planDeposit,
  planOutputs,
  aspPayload,
  sameSource,
} from './notes.js'
export {
  type Role,
  type EnvelopeRecipient,
  type SealTarget,
  type OpenTarget,
  ENVELOPE_SIZE,
  ENVELOPE_VERSION,
  ROLES,
  seal,
  open,
  checkHeader,
  decryptEnvelope,
  decodeNote,
  lineageReason,
} from './envelope.js'
export { kem as viewingKem } from './envelope-suite.js'
export * from './events.js'
export { type Snapshot, snapshot, reconcile, validateHistory } from './history.js'
export { DEPTH, Trees, type MerklePath, stateLeaf, keyLeaf, merklePath, rootOf } from './trees.js'
export {
  type EnvelopeAt,
  type FoundNote,
  type NoteRow,
  type Provenance,
  type ScanOptions,
  type ScanResult,
  type SetAsideEnvelope,
  type WalletSummary,
  requireSourceProvable,
  scan,
  summarize,
} from './scan.js'
export { type RestoreRequest, type RestoredWallet, recover, restore } from './restore.js'
export {
  type CircuitName,
  type CircuitInput,
  type CircuitRequest,
  type Signal,
  depositInputs,
  transactInputs,
  ragequitInputs,
} from './circuits.js'
export { type Proof, type Prover, proveRequest } from './prover.js'
export { type Canonical, canonical, digest, same } from './transcript.js'
