// SPDX-License-Identifier: GPL-3.0-or-later
// Prototype wallet core. The format is not final and has had no security review.
export { WalletError } from './errors.js'
export { MODULUS, FIELD_BYTES, NOTE_TAG, H, field } from './field.js'
export { type VaultConfig, vaultConfig, domain, depositId } from './config.js'
export {
  type VaultIdentity,
  type DepositTerms,
  type WithdrawTerms,
  depositContext,
  withdrawContext,
  deliveriesHash,
  shapeWord,
  keccak,
} from './calls.js'
export {
  type RegistrationTerms,
  registrationMessage,
  registrationSigner,
  signRegistration,
} from './registration.js'
export {
  type PublicReturnTerms,
  type OwnerCall,
  type SignedCall,
  publicReturnTerms,
  signOwnerCall,
} from './public-return.js'
export {
  type Language,
  type PhraseProblem,
  type PhraseReading,
  type UnknownWord,
  PHRASE_WORDS,
  phraseLanguage,
  readPhrase,
  sameWord,
} from './phrase.js'
export { encodeCode, decodeCode } from './code.js'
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
  ROLES,
  seal,
  open,
  checkHeader,
  decryptEnvelope,
  type OpenJob,
  decodeNote,
  lineageReason,
  envelopeJob,
} from './envelope.js'
export {
  type EnvelopeKem,
  type EnvelopeParts,
  ENVELOPE_KEM,
  ENVELOPE_VERSION,
  HEADER_SIZE,
  envelopeParts,
} from './envelope-header.js'
export { kem as viewingKem } from './envelope-suite.js'
export * from './events.js'
export {
  type Snapshot,
  type VerifyOptions,
  type Verified,
  type Reconciled,
  snapshot,
  reconcile,
  validateHistory,
  verifyHistory,
} from './history.js'
export {
  type TreeState,
  type RunningHash,
  type VaultState,
  spentHash,
  deliveredHash,
  vaultStateOf,
  checkFinalState,
} from './final-state.js'
export {
  type CompactOutput,
  type EventPiece,
  COMPACT_ENTRY_SIZE,
  MAX_PIECE_BYTES,
  PIECE_EVENTS,
  decodeCompact,
  decodeEvents,
  encodeCompact,
  encodeEvents,
} from './history-pieces.js'
export {
  type FetchPiece,
  type HistoryHead,
  type PieceBytes,
  type PieceRef,
  type PublicState,
  type VaultAt,
  EventOrder,
  HISTORY_FORMAT,
  HistoryState,
  formatHistoryHead,
  getPiece,
  parseHistoryHead,
  pieceName,
  readCompact,
  readHistory,
  tailName,
} from './history-reader.js'
export {
  type CheckMode,
  type RestoreProgress,
  type ProgressStore,
  MemoryProgressStore,
} from './progress.js'
export {
  DEPTH,
  Trees,
  type MerklePath,
  stateLeaf,
  keyLeaf,
  merklePath,
  rootOf,
  treesOf,
} from './trees.js'
export { type X25519, nobleX25519, loadSodiumX25519, fastestX25519 } from './x25519.js'
export { type EnvelopeOpener, checkOpener, localOpener, hpkeOpener } from './opener.js'
export {
  type BackendName,
  type OpenRequest,
  type OpenResponse,
  type OpenWorker,
  type WorkerPoolOptions,
  type WorkerOpener,
  answerOpen,
  workerOpener,
} from './open-worker.js'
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
  defaultOpener,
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
