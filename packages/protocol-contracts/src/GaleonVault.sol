// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-020
pragma solidity 0.8.39;

import {Bindings} from "./Bindings.sol";
import {IGaleonVault as V} from "./IGaleonVault.sol";
import {IPoseidon2, IPoseidon3, requireField} from "./Poseidon.sol";
import {VaultTrees} from "./VaultTrees.sol";
import {IUsdc} from "./IUsdc.sol";
import {IDepositVerifier, IPublicReturnVerifier, IWithdrawalVerifier} from "./Verifiers.sol";

/// @title First Galeon test vault
/// @notice Test assets only. Its settings are fixed when it is deployed. It has no owner, no upgrade and
/// no call that changes a verifier, and no deployed key can move funds: the publisher can only change
/// the approved root. Whoever made the test proof keys could forge a withdrawal, so these keys are for
/// test money only. `IGaleonVault` describes every call.
/// @dev Each operation runs its checks in this order: the call by itself, then what is final (spent,
/// used, registered), then time and limits, then roots, then the proof. After the checks come all
/// changes to storage and events, and the USDC transfers are last.
contract GaleonVault is V, VaultTrees {
    struct Settings {
        address token;
        uint256 cap; // above zero and below 2^128
        uint64 version;
        bytes32 configId;
        address approvalsPublisher;
        bytes32 approvalsEncryptionKey;
        IPoseidon2 hash2;
        IPoseidon3 hash3;
        IDepositVerifier depositVerifier;
        IWithdrawalVerifier withdrawalVerifier;
        IPublicReturnVerifier publicReturnVerifier;
    }

    /// @dev `registered` and `nonce` of an owner record follow from the viewing key, which is never
    /// zero once stored. A registration is the only thing that uses a nonce here.
    struct Keys {
        uint256 nullifyingKeyHash;
        uint256 authDigest;
        bytes32 viewingKey;
    }

    /// @dev One storage slot. Amounts are below 2^128.
    struct Issued {
        bool issued;
        bool fromDeposit;
        uint128 value; // zero unless it came from a deposit
    }

    /// @notice A setting is zero, out of range or not the right contract. Only the constructor sends it.
    error WrongSetting();

    /// @notice A call to an operation came from inside another one.
    error ReentrantCall();

    address public immutable token;
    uint256 public immutable cap;
    uint64 public immutable version;
    bytes32 public immutable configId;
    address public immutable approvalsPublisher;
    bytes32 public immutable approvalsEncryptionKey;
    uint256 public immutable deploymentBlock;

    IDepositVerifier internal immutable DEPOSIT_VERIFIER;
    IWithdrawalVerifier internal immutable WITHDRAWAL_VERIFIER;
    IPublicReturnVerifier internal immutable PUBLIC_RETURN_VERIFIER;

    uint256 internal constant SHAPE_1X1 = 257;
    uint256 internal constant ENVELOPE_LENGTH = 314;
    uint256 internal constant PROOF_LENGTH = 512;

    /// @dev The gas that must be left just before each verifier is called. A generated verifier answers
    /// false when one of its curve operations runs out of gas, so with less the vault doesn't ask it.
    ///
    /// With real proofs, the lowest gas at this point that gets a good proof accepted is 220,077 for a
    /// deposit, 253,256 for a withdrawal and 244,868 for a public return. Most of it is the price of the
    /// curve operations, fixed by EIP-2537. The rest is the first call to the verifier's address, its
    /// input, the 1/64 that each call keeps back and the 2,000 that a verifier keeps back. Every good proof
    /// of one kind needs the same, within one unit of gas, so the numbers below are only about 1% higher.
    /// That is enough for the same code without the Yul optimizer, which needs up to 2,152 more.
    /// `test/LowGas.t.sol` measures the need again and compares.
    ///
    /// This is a lower limit only: a verifier gets all the gas that a call can pass on. The vault can't be
    /// upgraded, so with a cap a later rise in prices could block every withdrawal for good. After such a
    /// rise these numbers would be too low to notice every call with too little gas, but calls with
    /// enough gas keep working.
    uint256 private constant DEPOSIT_PROOF_GAS = 222_500;
    uint256 private constant WITHDRAWAL_PROOF_GAS = 256_000;
    uint256 private constant PUBLIC_RETURN_PROOF_GAS = 247_500;

    /// @dev What the approved hash contracts answer for (1, 2) and (1, 2, 3).
    uint256 private constant HASH_OF_1_2 =
        28821147804331559602169231704816259064962739503761913593647409715501647586810;
    uint256 private constant HASH_OF_1_2_3 =
        41091099622722973056082071867846799679887891223501702244297781245659866568853;

    uint256 public totalOwed;
    uint256 internal depositCount;
    uint256 internal spentCount;
    bytes32 internal spentHash;
    bytes32 internal deliveredHash;

    mapping(address owner => Keys keys) internal keysOf;
    mapping(uint256 commitment => Issued record) internal commitments;
    mapping(uint256 nullifier => bool spent) internal spent;

    bool private transient entered;

    /// @dev Operations can't run inside each other.
    modifier nonReentrant() {
        if (entered) revert ReentrantCall();
        entered = true;
        _;
        entered = false;
    }

    constructor(Settings memory settings) VaultTrees(settings.hash2, settings.hash3) {
        if (
            settings.cap == 0 || settings.cap >> 128 != 0 || settings.version == 0
                || settings.configId == 0 || settings.approvalsPublisher == address(0)
                || settings.approvalsEncryptionKey == 0
        ) revert WrongSetting();
        if (settings.token.code.length == 0) revert WrongSetting();
        _requireAnswer(
            address(settings.hash2),
            abi.encodeCall(IPoseidon2.poseidon, ([uint256(1), 2])),
            HASH_OF_1_2
        );
        _requireAnswer(
            address(settings.hash3),
            abi.encodeCall(IPoseidon3.poseidon, ([uint256(1), 2, 3])),
            HASH_OF_1_2_3
        );
        _requireFalse(address(settings.depositVerifier), IDepositVerifier.verifyProof.selector, 4);
        _requireFalse(
            address(settings.withdrawalVerifier), IWithdrawalVerifier.verifyProof.selector, 8
        );
        _requireFalse(
            address(settings.publicReturnVerifier), IPublicReturnVerifier.verifyProof.selector, 7
        );

        token = settings.token;
        cap = settings.cap;
        version = settings.version;
        configId = settings.configId;
        approvalsPublisher = settings.approvalsPublisher;
        approvalsEncryptionKey = settings.approvalsEncryptionKey;
        deploymentBlock = block.number;
        DEPOSIT_VERIFIER = settings.depositVerifier;
        WITHDRAWAL_VERIFIER = settings.withdrawalVerifier;
        PUBLIC_RETURN_VERIFIER = settings.publicReturnVerifier;
    }

    /// @dev A verifier must answer false to an empty proof: 512 zero bytes and only zero signals.
    function _requireFalse(address verifier, bytes4 selector, uint256 signals) private view {
        _requireAnswer(
            verifier, abi.encodePacked(selector, new bytes(PROOF_LENGTH + 32 * signals)), 0
        );
    }

    /// @dev The answer must be exactly one word with the expected value. An address without code answers
    /// nothing, so it is refused too. This notices a contract in the wrong place, not every wrong
    /// contract: one that is right for this call only, one whose behaviour can change later, or a verifier
    /// made from another key, passes. No question here needs more gas than a withdrawal's proof, and
    /// storing the vault's code later needs far more, so this refuses no deployment that could work.
    function _requireAnswer(address account, bytes memory data, uint256 expected) private view {
        _requireGas(WITHDRAWAL_PROOF_GAS);
        (bool success, bytes memory answer) = account.staticcall(data);
        if (!success || answer.length != 32 || abi.decode(answer, (uint256)) != expected) {
            revert WrongSetting();
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Register
    // ---------------------------------------------------------------------------------------------

    function register(
        address owner,
        uint256 nullifyingKeyHash,
        uint256 authDigest,
        bytes32 viewingKey,
        uint256 nonce,
        uint256 deadline,
        bytes calldata signature
    ) external nonReentrant {
        requireField(nullifyingKeyHash);
        requireField(authDigest);
        requireField(nonce);
        requireField(deadline);
        if (viewingKey == 0) revert V.ZeroViewingKey();
        // An owner without a record still has the first nonce, zero.
        if (keysOf[owner].viewingKey != 0) revert V.OwnerAlreadyRegistered(owner);
        _requireBefore(deadline);
        if (nonce != 0) revert V.WrongNonce(nonce, 0);
        Bindings.Registration memory message = Bindings.Registration({
            keystore: address(this),
            owner: owner,
            nullifyingKeyHash: nullifyingKeyHash,
            authDigest: authDigest,
            viewingKey: viewingKey,
            nonce: nonce,
            deadline: deadline
        });
        Bindings.requireSigner(owner, Bindings.registerDigest(_vaultId(), message), signature);

        // Checks the room in the keystore before it changes anything.
        uint256 index = _addKeys(owner, nullifyingKeyHash, authDigest);
        keysOf[owner] = Keys(nullifyingKeyHash, authDigest, viewingKey);
        emit V.KeysRegistered(index, owner, nullifyingKeyHash, authDigest, viewingKey, index);
    }

    // ---------------------------------------------------------------------------------------------
    // Deposit
    // ---------------------------------------------------------------------------------------------

    function deposit(
        V.DepositTerms calldata terms,
        bytes calldata envelope,
        bytes calldata approvalsRecord,
        bytes calldata proof
    ) external nonReentrant {
        _checkDeposit(terms, envelope, approvalsRecord);
        bytes32 hash = Bindings.depositHash(_vaultId(), terms, envelope, approvalsRecord);
        _verifyDeposit(terms, Bindings.contextOf(hash), proof);

        depositCount++;
        totalOwed += terms.value;
        _issue(terms.commitment, Issued(true, true, uint128(terms.value)), envelope);
        emit V.Deposit(
            terms.commitment,
            terms.funder,
            terms.value,
            terms.fee,
            terms.feeRecipient,
            approvalsRecord
        );

        _pull(terms.funder, terms.value + terms.fee);
        _pay(terms.feeRecipient, terms.fee);
    }

    function _checkDeposit(
        V.DepositTerms calldata terms,
        bytes calldata envelope,
        bytes calldata approvalsRecord
    ) private view {
        requireField(terms.commitment);
        requireField(terms.value);
        requireField(terms.fee);
        requireField(terms.deadline);
        _requireAmount(terms.value);
        _requireAmount(terms.fee);
        if (terms.value == 0) revert V.ZeroValue();
        _requireFeeRecipient(terms.fee, terms.feeRecipient);
        _requireEnvelope(envelope);
        _requireEnvelope(approvalsRecord);
        if (msg.sender != terms.funder) revert V.CallerNotFunder(msg.sender);

        _requireNew(terms.commitment);
        _requireBefore(terms.deadline);
        uint256 room = cap - totalOwed;
        if (terms.value > room) revert V.CapExceeded(terms.value, room);
        // Every deposit uses one approval place, approved or not.
        if (depositCount == APPROVED_PLACES) revert V.ApprovalPlacesFull();
        _requireNoteRoom();
    }

    function _verifyDeposit(V.DepositTerms calldata terms, uint256 context, bytes calldata proof)
        private
        view
    {
        (uint256[4] memory a, uint256[8] memory b, uint256[4] memory c) = _points(proof);
        uint256[4] memory signals =
            [terms.commitment, uint256(uint160(token)), terms.value, context];
        _requireGas(DEPOSIT_PROOF_GAS);
        if (!DEPOSIT_VERIFIER.verifyProof(a, b, c, signals)) revert V.InvalidProof();
    }

    // ---------------------------------------------------------------------------------------------
    // Approvals
    // ---------------------------------------------------------------------------------------------

    function publishApprovals(uint256 root, uint256 size) external nonReentrant {
        if (msg.sender != approvalsPublisher) revert V.CallerNotPublisher(msg.sender);
        _setApprovedRoot(root, size);
    }

    // ---------------------------------------------------------------------------------------------
    // Withdraw or pay
    // ---------------------------------------------------------------------------------------------

    function withdraw(
        uint256 nullifier,
        uint256 commitment,
        V.ProofRoots calldata roots,
        V.WithdrawTerms calldata terms,
        bytes[] calldata envelopes,
        bytes calldata proof
    ) external nonReentrant {
        _checkWithdrawal(nullifier, commitment, roots, terms, envelopes);
        bytes32 hash = Bindings.withdrawalHash(_vaultId(), terms, envelopes);
        _verifyWithdrawal(
            [
                nullifier,
                commitment,
                roots.state,
                roots.keystore,
                roots.approved,
                terms.amountOut,
                terms.amountOut == 0 ? 0 : uint256(uint160(token)),
                Bindings.contextOf(hash)
            ],
            proof
        );

        totalOwed -= terms.amountOut;
        _spend(nullifier, V.Operation.Withdrawal);
        _issue(commitment, Issued(true, false, 0), envelopes[0]);
        _emitWithdrawal(nullifier, terms);

        _pay(terms.destination, terms.amountOut - terms.fee);
        _pay(terms.feeRecipient, terms.fee);
    }

    function _checkWithdrawal(
        uint256 nullifier,
        uint256 commitment,
        V.ProofRoots calldata roots,
        V.WithdrawTerms calldata terms,
        bytes[] calldata envelopes
    ) private view {
        requireField(nullifier);
        requireField(commitment);
        requireField(roots.state);
        requireField(roots.keystore);
        requireField(roots.approved);
        _checkWithdrawTerms(terms);
        if (envelopes.length != 1) revert V.WrongEnvelopeCount(envelopes.length);
        _requireEnvelope(envelopes[0]);

        _requireUnspent(nullifier);
        _requireNew(commitment);
        _requireBefore(terms.deadline);
        _requireNoteRoom();
        _requireStateRoot(roots.state);
        _requireKeystoreRoot(roots.keystore);
        _requireApprovedRoot(roots.approved);
    }

    function _checkWithdrawTerms(V.WithdrawTerms calldata terms) private view {
        requireField(terms.shape);
        requireField(terms.amountOut);
        requireField(terms.fee);
        requireField(terms.deadline);
        _requireAmount(terms.amountOut);
        _requireAmount(terms.fee);
        if (terms.shape != SHAPE_1X1) revert V.UnsupportedShape(terms.shape);
        if (terms.adapter != address(0)) revert V.AdapterNotZero(terms.adapter);
        if (terms.quoteId != 0) revert V.QuoteIdNotZero(terms.quoteId);
        if (terms.fee > terms.amountOut) revert V.FeeTooHigh(terms.fee);

        address destination = terms.destination;
        if (terms.amountOut == 0) {
            // A private payment. Nothing leaves the vault, so nobody receives anything.
            if (destination != address(0)) revert V.WrongDestination(destination);
            if (terms.feeRecipient != address(0)) revert V.WrongFeeRecipient(terms.feeRecipient);
        } else if (destination == address(0) || destination == address(this)) {
            revert V.WrongDestination(destination);
        }
        _requireFeeRecipient(terms.fee, terms.feeRecipient);
    }

    function _verifyWithdrawal(uint256[8] memory signals, bytes calldata proof) private view {
        (uint256[4] memory a, uint256[8] memory b, uint256[4] memory c) = _points(proof);
        _requireGas(WITHDRAWAL_PROOF_GAS);
        if (!WITHDRAWAL_VERIFIER.verifyProof(a, b, c, signals)) revert V.InvalidProof();
    }

    function _emitWithdrawal(uint256 nullifier, V.WithdrawTerms calldata terms) private {
        uint256[] memory nullifiers = new uint256[](1);
        nullifiers[0] = nullifier;
        emit V.Withdrawal(
            nullifiers,
            terms.destination,
            terms.amountOut,
            terms.fee,
            terms.feeRecipient,
            terms.adapter,
            terms.quoteId
        );
    }

    // ---------------------------------------------------------------------------------------------
    // Public return
    // ---------------------------------------------------------------------------------------------

    function publicReturn(
        uint256 nullifier,
        V.PublicReturnTerms calldata terms,
        bytes calldata signature,
        bytes calldata proof
    ) external nonReentrant {
        _checkPublicReturn(nullifier, terms, signature);
        _verifyPublicReturn(nullifier, terms, proof);

        totalOwed -= terms.value;
        _spend(nullifier, V.Operation.PublicReturn);
        emit V.PublicReturn(
            terms.commitment,
            nullifier,
            terms.owner,
            terms.value,
            terms.label,
            terms.fee,
            terms.feeRecipient
        );

        _pay(terms.owner, terms.value - terms.fee);
        _pay(terms.feeRecipient, terms.fee);
    }

    function _checkPublicReturn(
        uint256 nullifier,
        V.PublicReturnTerms calldata terms,
        bytes calldata signature
    ) private view {
        requireField(nullifier);
        requireField(terms.commitment);
        requireField(terms.keystoreRoot);
        requireField(terms.value);
        requireField(terms.label);
        requireField(terms.fee);
        requireField(terms.deadline);
        _requireAmount(terms.value);
        _requireAmount(terms.fee);
        if (terms.value == 0) revert V.ZeroValue();
        if (terms.fee >= terms.value) revert V.FeeTooHigh(terms.fee);
        _requireFeeRecipient(terms.fee, terms.feeRecipient);

        _requireUnspent(nullifier);
        if (!commitments[terms.commitment].issued) {
            revert V.CommitmentNotIssued(terms.commitment);
        }
        _requireOwnerAgrees(nullifier, terms, signature);
        _requireKeystoreRoot(terms.keystoreRoot);
    }

    /// @dev Without a signature the owner sends the call and pays no fee, and there is no deadline.
    /// With one, everything signed counts, whoever sends it.
    function _requireOwnerAgrees(
        uint256 nullifier,
        V.PublicReturnTerms calldata terms,
        bytes calldata signature
    ) private view {
        if (signature.length == 0) {
            if (msg.sender != terms.owner) revert V.CallerNotOwner(msg.sender);
            if (terms.fee != 0) revert V.FeeNotSigned(terms.fee);
            return;
        }
        _requireBefore(terms.deadline);
        bytes32 digest = Bindings.publicReturnDigest(
            _vaultId(), nullifier, terms.fee, terms.feeRecipient, terms.deadline
        );
        Bindings.requireSigner(terms.owner, digest, signature);
    }

    function _verifyPublicReturn(
        uint256 nullifier,
        V.PublicReturnTerms calldata terms,
        bytes calldata proof
    ) private view {
        (uint256[4] memory a, uint256[8] memory b, uint256[4] memory c) = _points(proof);
        uint256[7] memory signals = [
            nullifier,
            terms.commitment,
            terms.keystoreRoot,
            uint256(uint160(terms.owner)),
            terms.value,
            uint256(uint160(token)),
            terms.label
        ];
        _requireGas(PUBLIC_RETURN_PROOF_GAS);
        if (!PUBLIC_RETURN_VERIFIER.verifyProof(a, b, c, signals)) revert V.InvalidProof();
    }

    // ---------------------------------------------------------------------------------------------
    // Shared checks
    // ---------------------------------------------------------------------------------------------

    function _vaultId() private view returns (Bindings.VaultId memory) {
        return Bindings.VaultId(block.chainid, address(this), configId);
    }

    function _requireBefore(uint256 deadline) private view {
        if (block.timestamp >= deadline) revert V.DeadlinePassed(deadline);
    }

    /// @dev Called after the field check of the same number.
    function _requireAmount(uint256 amount) private pure {
        if (amount >> 128 != 0) revert V.AmountTooLarge(amount);
    }

    /// @dev A fee needs a recipient other than the vault.
    function _requireFeeRecipient(uint256 fee, address feeRecipient) private view {
        if (fee != 0 && (feeRecipient == address(0) || feeRecipient == address(this))) {
            revert V.WrongFeeRecipient(feeRecipient);
        }
    }

    function _requireEnvelope(bytes calldata envelope) private pure {
        if (envelope.length != ENVELOPE_LENGTH) revert V.WrongEnvelopeLength(envelope.length);
    }

    function _requireNew(uint256 commitment) private view {
        if (commitments[commitment].issued) revert V.CommitmentAlreadyUsed(commitment);
    }

    function _requireUnspent(uint256 nullifier) private view {
        if (spent[nullifier]) revert V.NullifierAlreadySpent(nullifier);
    }

    /// @dev Splits a proof into A, B and C for a verifier.
    function _points(bytes calldata proof)
        private
        pure
        returns (uint256[4] memory a, uint256[8] memory b, uint256[4] memory c)
    {
        if (proof.length != PROOF_LENGTH) revert V.InvalidProof();
        return abi.decode(proof, (uint256[4], uint256[8], uint256[4]));
    }

    /// @dev Called right before a question whose answer would be misread if its gas ran out.
    function _requireGas(uint256 needed) private view {
        if (gasleft() < needed) revert V.NotEnoughGas();
    }

    // ---------------------------------------------------------------------------------------------
    // Shared effects
    // ---------------------------------------------------------------------------------------------

    /// @dev Withdrawals and public returns share one set of spent nullifiers. Each one enters the
    /// running hash once, in the order of the events.
    function _spend(uint256 nullifier, V.Operation operation) private {
        spent[nullifier] = true;
        spentHash = Bindings.nextSpent(spentHash, nullifier);
        emit V.NullifierSpent(nullifier, spentCount, operation);
        spentCount++;
    }

    /// @dev Records a commitment and adds its note to the tree and to the running hash.
    function _issue(uint256 commitment, Issued memory record, bytes calldata envelope) private {
        commitments[commitment] = record;
        uint256 index = _addNote(commitment);
        deliveredHash =
            Bindings.nextDelivered(deliveredHash, index, commitment, keccak256(envelope));
        emit V.NoteAdded(index, commitment, block.timestamp, envelope);
    }

    // ---------------------------------------------------------------------------------------------
    // Transfers. Each one checks the balance of both sides, and changes them by the exact amount.
    // ---------------------------------------------------------------------------------------------

    function _pull(address from, uint256 amount) internal {
        IUsdc usdc = IUsdc(token);
        uint256 payerBefore = usdc.balanceOf(from);
        uint256 vaultBefore = usdc.balanceOf(address(this));
        if (!usdc.transferFrom(from, address(this), amount)) revert V.TransferFailed();
        _requireBalance(usdc, from, payerBefore - amount);
        _requireBalance(usdc, address(this), vaultBefore + amount);
    }

    function _pay(address to, uint256 amount) internal {
        if (amount == 0) return;
        IUsdc usdc = IUsdc(token);
        uint256 vaultBefore = usdc.balanceOf(address(this));
        uint256 recipientBefore = usdc.balanceOf(to);
        if (!usdc.transfer(to, amount)) revert V.TransferFailed();
        _requireBalance(usdc, address(this), vaultBefore - amount);
        _requireBalance(usdc, to, recipientBefore + amount);
    }

    function _requireBalance(IUsdc usdc, address account, uint256 expected) private view {
        uint256 actual = usdc.balanceOf(account);
        if (actual != expected) revert V.InexactTransfer(account, expected, actual);
    }

    // ---------------------------------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------------------------------

    function summary() external view returns (V.Summary memory) {
        return V.Summary({
            state: V.TreeSummary(stateTree.root, stateTree.size),
            keystore: V.TreeSummary(keystoreTree.root, keystoreTree.size),
            approved: V.TreeSummary(approvedRoot, approvedSize),
            spentCount: spentCount,
            spentHash: spentHash,
            deliveredHash: deliveredHash,
            paused: false,
            switchedOff: false
        });
    }

    function ownerRecord(address owner) external view returns (V.OwnerRecord memory) {
        Keys memory keys = keysOf[owner];
        bool registered = keys.viewingKey != 0;
        return V.OwnerRecord({
            registered: registered,
            nullifyingKeyHash: keys.nullifyingKeyHash,
            authDigest: keys.authDigest,
            viewingKey: keys.viewingKey,
            nonce: registered ? 1 : 0
        });
    }

    function commitmentRecord(uint256 commitment)
        external
        view
        returns (V.CommitmentRecord memory)
    {
        Issued memory record = commitments[commitment];
        return V.CommitmentRecord(record.issued, record.fromDeposit, record.value);
    }

    function isSpent(uint256 nullifier) external view returns (bool) {
        return spent[nullifier];
    }

    function rootRecord(V.Tree tree, uint256 root) external view returns (V.RootRecord memory) {
        return _rootRecord(tree, root);
    }

    function keystore() external view returns (address) {
        return address(this);
    }

    function adapter() external pure returns (address) {
        return address(0);
    }

    function depositVerifier() external view returns (address) {
        return address(DEPOSIT_VERIFIER);
    }

    function withdrawalVerifier() external view returns (address) {
        return address(WITHDRAWAL_VERIFIER);
    }

    function publicReturnVerifier() external view returns (address) {
        return address(PUBLIC_RETURN_VERIFIER);
    }

    function hash2() external view returns (address) {
        return address(HASH_2);
    }

    function hash3() external view returns (address) {
        return address(HASH_3);
    }
}
