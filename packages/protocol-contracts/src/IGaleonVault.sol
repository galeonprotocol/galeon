// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-001
pragma solidity 0.8.39;

/// @title First Galeon test vault: calls, reads, events and errors
/// @notice Test assets only.
///
/// Numbers. Every `uint256` sent to an operation must be below the BLS12-381 scalar field size `r`, or
/// the call reverts with `NotBelowFieldSize`. This is checked before anything else about the number,
/// also when nothing is approved. Nothing is reduced: Poseidon gives `x` and `x + r` the same hash, so
/// a larger value could pass for another one. `viewingKey` is raw X25519 bytes, not a number: it may be
/// at or above `r`, because it is only stored and never goes into Poseidon. It can't be zero.
///
/// Amounts are base units of USDC, below 2^128. One from 2^128 up to `r` gets `AmountTooLarge`.
///
/// Reads have neither limit. They never revert for a large value: they answer that it isn't spent,
/// issued or known.
///
/// Approvals. While the current approved root is zero, nothing is approved, and every approved root
/// below `r` gets `NothingApproved`, before any other error about that root. The caller has to wait,
/// because a new proof wouldn't help.
///
/// Fees. In every operation, a fee above zero needs a recipient other than the vault, or the call
/// reverts with `WrongFeeRecipient`.
///
/// Proofs. `proof` is the Groth16 proof in 512 bytes: A (128), B (256), C (128). Each coordinate is 64
/// bytes, big-endian, padded on the left. B is x.c0, x.c1, y.c0, y.c1, as in EIP-2537 and in the
/// verifier that snarkjs 0.8.0 generates.
///
/// The vault fills in the token, its own address, the chain ID, `configId` and the proof context, so
/// no call takes them.
///
/// Owners. An owner signs with plain ECDSA, and the vault never asks the owner's code (ERC-1271). So a
/// contract without a key of its own can't register or own a note that can be spent. It can still fund a
/// deposit, receive a withdrawal or a fee, and be the approvals publisher.
///
/// Places. There is room for 4,194,304 notes, 262,144 owners and 262,144 deposits, and no place is ever
/// freed. Once the notes are full, only registrations, approvals and public returns still work.
///
/// Gas. Clients should estimate the gas of each call. The vault's own minimums are in its code, so a later
/// rise in the prices of curve operations can make them too low, and a call with too little gas can then
/// get `InvalidProof`.
///
/// Settings. The cap, the largest deposit, the approvals publisher and the approvals encryption key can
/// change at any time. Each change has its own event with the old and the new value, and the first values
/// get the same events when the vault is created, with zero as the old value. No change blocks a public
/// return. A change of the publisher can stop withdrawals and private payments indirectly, because a new
/// publisher can publish zero.
///
/// Fixed. The chain, the address, `token`, `configId`, `version`, `deploymentBlock`, `settingsMax`, the
/// three verifiers and the two hash contracts never change. In a vault that can be upgraded, an upgrade
/// can't change the chain or the address, and it compares the others. That stops mistakes, not a dishonest
/// upgrade admin. `IUpgradeableGaleonVault` has the reads and events of such a vault.
///
/// Event order. In every transaction, `NoteAdded` comes before the `Deposit` or `Withdrawal` that made
/// the note. The app stops reading a vault that breaks this order.
interface IGaleonVault {
    // ---------------------------------------------------------------------------------------------
    // Types
    // ---------------------------------------------------------------------------------------------

    enum Tree {
        State,
        Keystore,
        Approved
    }

    /// @notice What spent a nullifier.
    enum Operation {
        Withdrawal,
        PublicReturn
    }

    struct DepositTerms {
        address funder; // must be the caller
        uint256 commitment;
        uint256 value; // what the note is worth
        uint256 fee; // paid on top of the value
        address feeRecipient;
        uint256 deadline; // valid while block time is below it
    }

    /// @notice The three roots a withdrawal proof was made against.
    struct ProofRoots {
        uint256 state;
        uint256 keystore;
        uint256 approved;
    }

    struct WithdrawTerms {
        uint256 shape; // 256 * inputs + outputs. Only 257 (1x1) exists here
        address destination;
        uint256 amountOut; // includes the fee. Zero is a private payment
        uint256 fee;
        address feeRecipient;
        address adapter; // must be zero
        bytes32 quoteId; // must be zero
        uint256 deadline; // valid while block time is below it
    }

    struct PublicReturnTerms {
        uint256 commitment;
        uint256 keystoreRoot;
        address owner; // receives value - fee
        uint256 value;
        uint256 label;
        uint256 fee;
        address feeRecipient;
        uint256 deadline; // part of what the owner signs. No deadline without a signature
    }

    struct TreeSummary {
        uint256 root;
        uint256 size;
    }

    struct Summary {
        TreeSummary state;
        TreeSummary keystore;
        TreeSummary approved;
        uint256 spentCount;
        bytes32 spentHash;
        bytes32 deliveredHash;
        bool paused; // always false in this vault
        bool switchedOff; // always false in this vault
    }

    struct OwnerRecord {
        bool registered; // the keys mean nothing while this is false
        uint256 nullifyingKeyHash;
        uint256 authDigest;
        bytes32 viewingKey;
        uint256 nonce; // the one the next signature must use
    }

    struct CommitmentRecord {
        bool issued;
        bool fromDeposit;
        uint256 value; // zero unless it came from a deposit
    }

    struct RootRecord {
        bool known;
        uint256 retiredAt; // block time when it was replaced, zero while current
    }

    // ---------------------------------------------------------------------------------------------
    // Operations
    // ---------------------------------------------------------------------------------------------

    /// @notice Registers an owner's keys for good. Anyone may send it.
    /// @dev The nullifying key must never change, in a later vault either: another key gives the same note a
    /// second nullifier, so it could be spent twice.
    /// @param viewingKey Any 32 bytes except zero. It may be at or above `r`.
    /// @param signature The owner's EIP-712 `Register` signature: r, s, v in 65 bytes.
    function register(
        address owner,
        uint256 nullifyingKeyHash,
        uint256 authDigest,
        bytes32 viewingKey,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) external;

    /// @notice Takes value + fee in USDC from the funder's allowance and adds one note.
    /// @param envelope The note envelope, 314 bytes.
    /// @param approvalsRecord The record for the approvals publisher, 314 bytes.
    function deposit(
        DepositTerms calldata terms,
        bytes calldata envelope,
        bytes calldata approvalsRecord,
        bytes calldata proof
    ) external;

    /// @notice Replaces the approved root at once. Only the approvals publisher may call it.
    /// @dev Root and size are both zero, which means nothing is approved, or both above zero. If only
    /// one is zero, it reverts with `ApprovedRootSizeMismatch`, which is checked after
    /// `NotBelowFieldSize` and before `TooManyApprovals`.
    ///
    /// The vault can't check that the root and size match real deposits. The publisher can stop every
    /// withdrawal and private payment, but can't move funds or stop deposits and public returns. A small
    /// approved set makes a withdrawal easy to link to its deposit. After another root is published,
    /// withdrawals already on their way need a new proof.
    /// @param size How many approved labels the root covers, at most 262,144.
    function publishApprovals(uint256 root, uint256 size) external;

    /// @notice Spends one note and adds one. Pays out, or stays private when `amountOut` is zero.
    /// @dev For a private payment, destination, fee and fee recipient must be zero too. The nullifier is
    /// checked before any root. The fee may equal `amountOut`, and then the destination gets nothing.
    /// @param nullifier Can be spent once, so it makes the call single-use.
    /// @param commitment The new note.
    /// @param envelopes Exactly one, of 314 bytes.
    function withdraw(
        uint256 nullifier,
        uint256 commitment,
        ProofRoots calldata roots,
        WithdrawTerms calldata terms,
        bytes[] calldata envelopes,
        bytes calldata proof
    ) external;

    /// @notice Pays a note back to its owner in public. Needs no approval and adds no note.
    /// @dev Without a signature, only the owner may call it, with no fee, and there is no deadline. With
    /// one, everything signed counts, the deadline too, whoever sends it, the owner included. After the
    /// numbers and the fee, the checks run in this order: nullifier, commitment, then the caller or the
    /// deadline and signature, then the keystore root, then the proof. Withdrawals and public returns share
    /// one set of spent nullifiers.
    ///
    /// It can only pay the owner. An owner that USDC blocks can't use it, and if the deposit isn't approved
    /// there is no other way out. Its event shows the owner, the commitment and the label together.
    /// @param nullifier Can be spent once, so it makes the call single-use.
    /// @param signature The owner's EIP-712 `PublicReturn` signature in 65 bytes, or empty.
    function publicReturn(
        uint256 nullifier,
        PublicReturnTerms calldata terms,
        bytes calldata signature,
        bytes calldata proof
    ) external;

    // ---------------------------------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------------------------------

    /// @notice Everything a restore compares, read at one block.
    function summary() external view returns (Summary memory);

    function ownerRecord(address owner) external view returns (OwnerRecord memory);

    /// @notice `issued` is false for a value this vault never issued, even one at or above `r`.
    function commitmentRecord(uint256 commitment) external view returns (CommitmentRecord memory);

    /// @notice False for a value never spent here, even one at or above `r`.
    function isSpent(uint256 nullifier) external view returns (bool);

    /// @notice Whether a tree ever had this root, and when it was replaced. Zero is never known, and
    /// neither is a value at or above `r`.
    function rootRecord(Tree tree, uint256 root) external view returns (RootRecord memory);

    /// @notice What the vault owes to all notes together.
    function totalOwed() external view returns (uint256);

    /// @notice The most the vault may owe after a deposit. It may be below `totalOwed`, and then only
    /// deposits are refused.
    function cap() external view returns (uint256);

    /// @notice The largest value of one deposit. The fee doesn't count.
    function maxDeposit() external view returns (uint256);

    /// @notice The highest value that `cap` and `maxDeposit` can get. It never changes.
    function settingsMax() external view returns (uint256);

    /// @notice Keccak-256 of the configuration file.
    function configId() external view returns (bytes32);

    function version() external view returns (uint64);

    /// @notice The vault's own address.
    function keystore() external view returns (address);

    function token() external view returns (address);

    /// @notice Always zero in this vault.
    function adapter() external view returns (address);

    /// @notice The block in which the vault's address was created. An upgrade doesn't change it.
    function deploymentBlock() external view returns (uint256);

    /// @notice Zero if there is none. Then nobody can publish, and the current approved root stays.
    function approvalsPublisher() external view returns (address);

    /// @notice X25519 public key that approvals records are sealed to.
    /// @dev The vault can't open a record, so it also accepts a deposit whose record is sealed to an older
    /// key.
    function approvalsEncryptionKey() external view returns (bytes32);

    /// @notice Who can change the four settings. It can't move funds or upgrade the vault.
    function settingsAdmin() external view returns (address);

    /// @notice Who has been named as the next settings admin and hasn't accepted yet, or zero.
    function pendingSettingsAdmin() external view returns (address);

    /// @notice The contract that checks the proofs of deposits. It never changes, like the two other
    /// verifiers and the two hash contracts below, so anyone can compare the code at all five addresses.
    function depositVerifier() external view returns (address);

    function withdrawalVerifier() external view returns (address);

    function publicReturnVerifier() external view returns (address);

    /// @notice The contract that hashes two inputs.
    function hash2() external view returns (address);

    /// @notice The contract that hashes three inputs.
    function hash3() external view returns (address);

    // ---------------------------------------------------------------------------------------------
    // Events
    // ---------------------------------------------------------------------------------------------

    /// @notice A note took a place in the state tree.
    /// @dev Emitted before the `Deposit` or `Withdrawal` of the same transaction.
    event NoteAdded(
        uint256 indexed leafIndex, uint256 indexed commitment, uint256 timestamp, bytes envelope
    );

    /// @dev Emitted after its `NoteAdded`.
    event Deposit(
        uint256 indexed commitment,
        address indexed funder,
        uint256 value,
        uint256 fee,
        address feeRecipient,
        bytes approvalsRecord
    );

    /// @param position Place in the running hash of spent nullifiers, from zero.
    event NullifierSpent(uint256 indexed nullifier, uint256 position, Operation operation);

    /// @notice The destination received amountOut - fee.
    /// @dev Emitted after its `NoteAdded`. `nullifiers` has one entry in this vault.
    event Withdrawal(
        uint256[] nullifiers,
        address indexed destination,
        uint256 amountOut,
        uint256 fee,
        address feeRecipient,
        address adapter,
        bytes32 quoteId
    );

    /// @notice The owner received value - fee.
    event PublicReturn(
        uint256 indexed commitment,
        uint256 indexed nullifier,
        address indexed owner,
        uint256 value,
        uint256 label,
        uint256 fee,
        address feeRecipient
    );

    /// @param position Order among all key changes, from zero. Equal to `leafIndex` in this vault,
    /// because keys can't be rotated. It leaves room for key changes in a later vault.
    event KeysRegistered(
        uint256 indexed leafIndex,
        address indexed owner,
        uint256 nullifyingKeyHash,
        uint256 authDigest,
        bytes32 viewingKey,
        uint256 position
    );

    /// @notice A tree has a new current root. Emitted for all three trees.
    /// @dev Its size is fixed, so its cost doesn't grow with the number of users.
    event RootPublished(Tree indexed tree, uint256 root, uint256 size, uint256 timestamp);

    /// @dev This event and the next three are also sent when a setting gets the same value again.
    event CapChanged(uint256 oldCap, uint256 newCap);

    event MaxDepositChanged(uint256 oldMaxDeposit, uint256 newMaxDeposit);

    /// @param newPublisher Zero when the publisher is removed.
    event ApprovalsPublisherChanged(address indexed oldPublisher, address indexed newPublisher);

    /// @notice Later deposits must seal their approvals record to the new key.
    event ApprovalsEncryptionKeyChanged(bytes32 oldKey, bytes32 newKey);

    /// @param pendingAdmin Zero when the offer is taken back.
    event SettingsAdminNamed(address indexed admin, address indexed pendingAdmin);

    /// @dev Nobody is waiting to accept after it.
    event SettingsAdminChanged(address indexed oldAdmin, address indexed newAdmin);

    // ---------------------------------------------------------------------------------------------
    // Errors: make a new proof
    // ---------------------------------------------------------------------------------------------

    /// @notice The tree never had this root, or the root is zero. For the approved tree, only while
    /// something is approved.
    error UnknownRoot(Tree tree, uint256 root);

    /// @notice The state root was replaced 30 minutes ago or more.
    error StateRootExpired(uint256 root, uint256 retiredAt);

    /// @notice The approved root was replaced by another one, which isn't zero. Only the current one
    /// works.
    error ApprovedRootReplaced(uint256 root);

    /// @notice Block time has reached the deadline. Never sent for a public return without a
    /// signature.
    error DeadlinePassed(uint256 deadline);

    // ---------------------------------------------------------------------------------------------
    // Errors: wait
    // ---------------------------------------------------------------------------------------------

    /// @notice The current approved root is zero, so no approved root works. Checked before
    /// `UnknownRoot` and `ApprovedRootReplaced` for the approved tree.
    error NothingApproved();

    // ---------------------------------------------------------------------------------------------
    // Errors: send more gas
    // ---------------------------------------------------------------------------------------------

    /// @notice Too little gas is left to check the proof, so this says nothing about the proof. The same
    /// call with the same proof can be sent again with more gas. Checked after every other check of the
    /// call, just before the proof. Errors of the USDC transfers come later.
    error NotEnoughGas();

    // ---------------------------------------------------------------------------------------------
    // Errors: stop
    // ---------------------------------------------------------------------------------------------

    error NullifierAlreadySpent(uint256 nullifier);

    error CommitmentAlreadyUsed(uint256 commitment);

    error OwnerAlreadyRegistered(address owner);

    // ---------------------------------------------------------------------------------------------
    // Errors: limit reached
    // ---------------------------------------------------------------------------------------------

    /// @notice The value is above the largest deposit. Checked just before `CapExceeded`.
    error DepositTooLarge(uint256 value, uint256 maxDeposit);

    /// @notice The deposit would take the total owed past the cap.
    /// @param room How much value still fits. Zero if the vault already owes the cap or more.
    error CapExceeded(uint256 value, uint256 room);

    error StateTreeFull();

    error KeystoreFull();

    /// @notice Every deposit uses one of the 262,144 approval places, and none is left.
    error ApprovalPlacesFull();

    /// @notice The published root covers more labels than the tree can hold. Checked after
    /// `ApprovedRootSizeMismatch`.
    error TooManyApprovals(uint256 size);

    // ---------------------------------------------------------------------------------------------
    // Errors: bad call
    // ---------------------------------------------------------------------------------------------

    /// @notice The verifier refused the proof, or it isn't 512 bytes. With 512 bytes but too little gas to
    /// check them, the call gets `NotEnoughGas` instead.
    error InvalidProof();

    /// @notice A number sent to an operation is at or above `r`. Checked before any other error about
    /// that number, `AmountTooLarge` and `NothingApproved` included.
    error NotBelowFieldSize(uint256 value);

    /// @notice The amount is 2^128 or more, but below `r`.
    error AmountTooLarge(uint256 amount);

    /// @notice The computed context is zero.
    error ZeroContext();

    error ZeroValue();

    /// @notice A registration needs a viewing key above zero.
    error ZeroViewingKey();

    error UnsupportedShape(uint256 shape);

    error WrongEnvelopeCount(uint256 count);

    /// @notice An envelope or approvals record isn't 314 bytes.
    error WrongEnvelopeLength(uint256 length);

    /// @notice More than amountOut in a withdrawal, or not below the value in a public return.
    error FeeTooHigh(uint256 fee);

    /// @notice Zero or the vault with a fee, in any operation, or set in a private payment.
    error WrongFeeRecipient(address feeRecipient);

    /// @notice Zero or the vault when money leaves, or set in a private payment.
    error WrongDestination(address destination);

    error AdapterNotZero(address adapter);

    error QuoteIdNotZero(bytes32 quoteId);

    /// @notice The signature isn't the owner's, or it isn't 65 bytes.
    error InvalidSignature();

    error WrongNonce(uint256 nonce, uint256 expected);

    error CallerNotFunder(address caller);

    /// @notice A public return without a signature came from someone else.
    error CallerNotOwner(address caller);

    /// @notice A public return has a fee but no signature from the owner.
    error FeeNotSigned(uint256 fee);

    error CallerNotPublisher(address caller);

    /// @notice In an approvals update, only one of root and size is zero. Checked before
    /// `TooManyApprovals`.
    error ApprovedRootSizeMismatch(uint256 root, uint256 size);

    /// @notice A public return names a commitment this vault never issued.
    error CommitmentNotIssued(uint256 commitment);

    // ---------------------------------------------------------------------------------------------
    // Errors: money moved wrong
    // ---------------------------------------------------------------------------------------------

    /// @notice USDC reported a failed transfer without reverting.
    error TransferFailed();

    /// @notice A USDC balance didn't change by the exact amount.
    /// @param expected The balance that the exact amount gives.
    /// @param actual The balance after the transfer.
    error InexactTransfer(address account, uint256 expected, uint256 actual);
}

/// @title Reads and events that only a vault with upgrades has
/// @notice Test assets only. The upgrade admin can replace the vault's code, so it could take all the money.
///
/// The vault stays at one address, and that address only has the code of a proxy. So the hash of the code
/// there says nothing about what runs. Read the address of the code from the proxy's own storage (ERC-1967),
/// because dishonest code can give another one in `implementation`. Compare the code at that address and
/// `release` with a published release.
///
/// With a release that an app doesn't know, reads and public returns keep working. New deposits should wait
/// for an update of the app.
interface IUpgradeableGaleonVault is IGaleonVault {
    /// @notice The address of the code that runs now, as that code gives it.
    function implementation() external view returns (address);

    /// @notice The number of that code, as it gives it. It goes up with each upgrade, and has nothing to do
    /// with `version`.
    function release() external view returns (uint64);

    /// @notice Who can upgrade the vault. Zero once that power has been given up for good.
    function upgradeAdmin() external view returns (address);

    /// @notice Who has been named as the next upgrade admin and hasn't accepted yet, or zero.
    function pendingUpgradeAdmin() external view returns (address);

    /// @param pendingAdmin Zero when the offer is taken back.
    event UpgradeAdminNamed(address indexed admin, address indexed pendingAdmin);

    /// @param newAdmin Zero when the power to upgrade is given up for good.
    /// @dev Nobody is waiting to accept after it.
    event UpgradeAdminChanged(address indexed oldAdmin, address indexed newAdmin);

    /// @notice Other code runs from now on. Also sent when the vault is created, with zero as the old
    /// release.
    event CodeReleased(uint64 oldRelease, uint64 newRelease, address indexed implementation);
}
