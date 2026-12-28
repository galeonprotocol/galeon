// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-020
pragma solidity 0.8.39;

import {Bindings} from "./Bindings.sol";
import {IGaleonVault as V} from "./IGaleonVault.sol";
import {IPoseidon2, IPoseidon3, requireField} from "./Poseidon.sol";
import {VaultTrees} from "./VaultTrees.sol";
import {IDepositVerifier, IPublicReturnVerifier, IWithdrawalVerifier} from "./Verifiers.sol";

/// @title First Galeon test vault
/// @notice Test assets only. Its settings are fixed when it is deployed. It has no owner, no upgrade and
/// no call that changes a verifier, and no key can move funds. `IGaleonVault` describes every call.
/// @dev Each operation runs its checks in this order: the call by itself, then what is final (spent,
/// used, registered), then time and limits, then roots, then the proof. After the checks come all
/// changes to storage and events, and the USDC transfers are last.
contract GaleonVault is VaultTrees {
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

    /// @notice A setting is zero, out of range or not a contract. Only the constructor sends it.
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

    uint256 public totalOwed;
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
        _requireContract(settings.token);
        _requireContract(address(settings.hash2));
        _requireContract(address(settings.hash3));
        _requireContract(address(settings.depositVerifier));
        _requireContract(address(settings.withdrawalVerifier));
        _requireContract(address(settings.publicReturnVerifier));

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

    function _requireContract(address account) private view {
        if (account.code.length == 0) revert WrongSetting();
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
    // Shared checks
    // ---------------------------------------------------------------------------------------------

    function _vaultId() private view returns (Bindings.VaultId memory) {
        return Bindings.VaultId(block.chainid, address(this), configId);
    }

    function _requireBefore(uint256 deadline) private view {
        if (block.timestamp >= deadline) revert V.DeadlinePassed(deadline);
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
}
