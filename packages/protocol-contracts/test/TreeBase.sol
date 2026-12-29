// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-009
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {LeanTree} from "../src/LeanTree.sol";
import {FIELD_SIZE, IPoseidon2, IPoseidon3} from "../src/Poseidon.sol";
import {VaultTrees} from "../src/VaultTrees.sol";

interface Vm {
    struct ChainInfo {
        uint256 forkId;
        uint256 chainId;
    }

    struct StorageAccess {
        address account;
        bytes32 slot;
        bool isWrite;
        bytes32 previousValue;
        bytes32 newValue;
        bool reverted;
    }

    struct AccountAccess {
        ChainInfo chainInfo;
        uint8 kind;
        address account;
        address accessor;
        bool initialized;
        uint256 oldBalance;
        uint256 newBalance;
        bytes deployedCode;
        uint256 value;
        bytes data;
        bool reverted;
        StorageAccess[] storageAccesses;
        uint64 depth;
        uint64 oldNonce;
        uint64 newNonce;
    }

    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
    function snapshotState() external returns (uint256 id);
    function revertToState(uint256 id) external returns (bool);
    function startStateDiffRecording() external;
    function stopAndReturnStateDiff() external returns (AccountAccess[] memory);
    function load(address target, bytes32 slot) external view returns (bytes32);
    function readFile(string calldata path) external view returns (string memory);
    function readFileBinary(string calldata path) external view returns (bytes memory);
    function parseJsonStringArray(string calldata json, string calldata key)
        external
        pure
        returns (string[] memory);
    function parseJsonBytes(string calldata json, string calldata key)
        external
        pure
        returns (bytes memory);
    function parseJsonUint(string calldata json, string calldata key)
        external
        pure
        returns (uint256);
    function parseJsonUintArray(string calldata json, string calldata key)
        external
        pure
        returns (uint256[] memory);
    function toString(uint256 value) external pure returns (string memory);
    function parseJsonBytes32(string calldata json, string calldata key)
        external
        pure
        returns (bytes32);
    function addr(uint256 key) external pure returns (address);
    function deriveKey(string calldata mnemonic, uint32 index) external pure returns (uint256);
    function sign(uint256 key, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function eip712HashTypedData(string calldata json) external pure returns (bytes32);
    function prank(address sender) external;
    function startPrank(address sender) external;
    function stopPrank() external;
    function roll(uint256 number) external;
    function getNonce(address account) external view returns (uint64);
    function computeCreateAddress(address deployer, uint256 nonce) external pure returns (address);
    function warp(uint256 time) external;
    function chainId(uint256 id) external;
    function expectRevert(bytes calldata data) external;
    function expectEmit(address emitter) external;
    function record() external;
    function accesses(address target)
        external
        returns (bytes32[] memory reads, bytes32[] memory writes);
    function snapshotGasLastFrame(string calldata group, string calldata name)
        external
        returns (uint256);
    function snapshotValue(string calldata group, string calldata name, uint256 value) external;
}

/// @notice Opens the internal functions and the storage of the trees to tests. It isn't the vault:
/// it has none of the vault's calls, and it only deploys on Foundry's local chain.
contract TreeHarness is VaultTrees {
    constructor(IPoseidon2 hash2, IPoseidon3 hash3) VaultTrees(hash2, hash3) {
        require(block.chainid == 31337, "tests only");
    }

    function addNote(uint256 commitment) external returns (uint256 index, uint256 gasUsed) {
        gasUsed = gasleft();
        index = _addNote(commitment);
        gasUsed -= gasleft();
    }

    function addKeys(address owner, uint256 nullifyingKeyHash, uint256 authDigest)
        external
        returns (uint256 index, uint256 gasUsed)
    {
        gasUsed = gasleft();
        index = _addKeys(owner, nullifyingKeyHash, authDigest);
        gasUsed -= gasleft();
    }

    function setApprovedRoot(uint256 root, uint256 size) external {
        _setApprovedRoot(root, size);
    }

    function requireStateRoot(uint256 root) external view {
        _requireStateRoot(root);
    }

    function requireKeystoreRoot(uint256 root) external view {
        _requireKeystoreRoot(root);
    }

    function requireApprovedRoot(uint256 root) external view {
        _requireApprovedRoot(root);
    }

    function rootRecord(V.Tree tree, uint256 root) external view returns (V.RootRecord memory) {
        return _rootRecord(tree, root);
    }

    function storedTime(V.Tree tree, uint256 root) external view returns (uint256) {
        return replacedAt[tree][root];
    }

    function summary(V.Tree tree) external view returns (uint256 root, uint256 size) {
        if (tree == V.Tree.Approved) return (approvedRoot, approvedSize);
        LeanTree.Data storage data = tree == V.Tree.State ? stateTree : keystoreTree;
        return (data.root, data.size);
    }

    /// @dev Puts a tree at any size, as if its leaves had been added one by one.
    function setTree(V.Tree tree, uint256 root, uint256 size, uint256[] calldata left) external {
        LeanTree.Data storage data = tree == V.Tree.State ? stateTree : keystoreTree;
        data.root = root;
        data.size = size;
        for (uint256 i; i < left.length; i++) {
            data.left[i] = left[i];
        }
    }

    /// @dev Real inserts can't repeat a root, so this forces one.
    function forceStateRoot(uint256 root) external {
        uint256 old = stateTree.root;
        stateTree.root = root;
        _recordRoot(V.Tree.State, old, root, stateTree.size);
    }
}

abstract contract TreeBase {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    IPoseidon2 hash2;
    IPoseidon3 hash3;
    TreeHarness trees;

    function setUp() public virtual {
        hash2 = IPoseidon2(deploy(creationCode(".poseidon2.creationCode")));
        hash3 = IPoseidon3(deploy(creationCode(".poseidon3.creationCode")));
        trees = new TreeHarness(hash2, hash3);
        vm.warp(1800000000);
    }

    function creationCode(string memory key) internal view returns (bytes memory) {
        return vm.parseJsonBytes(vm.readFile("generated/poseidon.json"), key);
    }

    /// @dev External, so that the memory each file takes is freed after every read.
    function readNumber(string calldata file, string calldata key) external view returns (uint256) {
        return vm.parseJsonUint(vm.readFile(file), key);
    }

    function readNumbers(string calldata file, string calldata key)
        external
        view
        returns (uint256[] memory)
    {
        return vm.parseJsonUintArray(vm.readFile(file), key);
    }

    function deploy(bytes memory code) internal returns (address created) {
        assembly ("memory-safe") {
            created := create(0, add(code, 32), mload(code))
        }
        require(created != address(0), "deployment failed");
    }

    function eq(uint256 found, uint256 expected, string memory what) internal pure {
        require(found == expected, what);
    }

    function field(uint256 seed) internal pure returns (uint256) {
        return seed % FIELD_SIZE;
    }

    function random(uint256 seed, uint256 i) internal pure returns (uint256) {
        return field(uint256(keccak256(abi.encode(seed, i))));
    }

    /// @dev LeanIMT by its definition: the largest power of two below `count` goes left, the rest
    /// goes right.
    function referenceRoot(uint256[] memory leaves, uint256 from, uint256 count)
        internal
        view
        returns (uint256)
    {
        if (count == 1) return leaves[from];
        uint256 half = 1;
        while (half * 2 < count) half *= 2;
        return hash2.poseidon(
            [referenceRoot(leaves, from, half), referenceRoot(leaves, from + half, count - half)]
        );
    }

    /// @dev The same definition for a large tree where every leaf but the last is one filler.
    /// `full[i]` is the root of 2^i fillers.
    function filledRoot(uint256[] memory full, uint256 count, uint256 last)
        internal
        view
        returns (uint256)
    {
        if (count == 1) return last;
        uint256 level;
        while (2 ** (level + 1) < count) level++;
        return hash2.poseidon([full[level], filledRoot(full, count - 2 ** level, last)]);
    }

    function fullRoots(uint256 filler, uint256 levels)
        internal
        view
        returns (uint256[] memory full)
    {
        full = new uint256[](levels);
        full[0] = filler;
        for (uint256 i = 1; i < levels; i++) {
            full[i] = hash2.poseidon([full[i - 1], full[i - 1]]);
        }
    }
}
