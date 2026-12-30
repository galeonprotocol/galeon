// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-008
pragma solidity 0.8.39;

import {IGaleonVault as V} from "./IGaleonVault.sol";
import {LeanTree} from "./LeanTree.sol";
import {IPoseidon2, IPoseidon3, requireField} from "./Poseidon.sol";

/// @title The vault's trees and root records
/// @notice Test assets only. The state tree has one leaf per note and the keystore tree one per owner.
/// The tree of approved labels is built off chain, so only its root and size are here.
/// @dev Internal functions only. The vault decides who may call them and when.
abstract contract VaultTrees {
    using LeanTree for LeanTree.Data;

    uint256 internal constant STATE_DEPTH = 22;
    uint256 internal constant KEYSTORE_DEPTH = 18;
    uint256 internal constant APPROVED_PLACES = 2 ** 18;

    /// @dev How long a state root still works after it is replaced.
    uint256 internal constant STATE_ROOT_WINDOW = 30 minutes;

    /// @dev Poseidon of the ASCII text "privacy_pools_note", the first input of every note leaf.
    uint256 internal constant NOTE_LEAF_TAG =
        19400509802338060149895130573397111920411781817193903632279402873440380504273;

    IPoseidon2 internal immutable HASH_2;
    IPoseidon3 internal immutable HASH_3;

    LeanTree.Data internal stateTree;
    LeanTree.Data internal keystoreTree;

    /// @dev Built off chain. Zero means that nothing is approved.
    uint256 internal approvedRoot;
    uint256 internal approvedSize;

    /// @dev Block time when each root was last replaced. A root is known if it is current or has a
    /// time here. The time means nothing while the root is current, so a root can come back.
    mapping(V.Tree tree => mapping(uint256 root => uint256 time)) internal replacedAt;

    constructor(IPoseidon2 hash2, IPoseidon3 hash3) {
        HASH_2 = hash2;
        HASH_3 = hash3;
    }

    // ---------------------------------------------------------------------------------------------
    // Changes
    // ---------------------------------------------------------------------------------------------

    /// @dev Adds the state leaf of a note: the hash of the tag, the commitment and the block time.
    function _addNote(uint256 commitment) internal returns (uint256 index) {
        requireField(commitment);
        _requireNoteRoom();
        uint256 leaf = HASH_3.poseidon([NOTE_LEAF_TAG, commitment, block.timestamp]);
        return _insert(V.Tree.State, stateTree, STATE_DEPTH, leaf);
    }

    /// @dev Adds the keystore leaf of an owner: the hash of the address, the nullifying key hash and
    /// the authorization digest.
    function _addKeys(address owner, uint256 nullifyingKeyHash, uint256 authDigest)
        internal
        returns (uint256 index)
    {
        requireField(nullifyingKeyHash);
        requireField(authDigest);
        if (keystoreTree.isFull(KEYSTORE_DEPTH)) revert V.KeystoreFull();
        uint256 leaf = HASH_3.poseidon([uint256(uint160(owner)), nullifyingKeyHash, authDigest]);
        return _insert(V.Tree.Keystore, keystoreTree, KEYSTORE_DEPTH, leaf);
    }

    /// @dev Replaces the approved root at once. Root and size are both zero, which means that nothing
    /// is approved, or both above zero. The checks run in this order: field size, only one of them
    /// zero, too many approvals.
    function _setApprovedRoot(uint256 root, uint256 size) internal {
        requireField(root);
        requireField(size);
        if ((root == 0) != (size == 0)) revert V.ApprovedRootSizeMismatch(root, size);
        if (size > APPROVED_PLACES) revert V.TooManyApprovals(size);
        uint256 old = approvedRoot;
        approvedRoot = root;
        approvedSize = size;
        _recordRoot(V.Tree.Approved, old, root, size);
    }

    function _insert(V.Tree tree, LeanTree.Data storage data, uint256 depth, uint256 leaf)
        private
        returns (uint256 index)
    {
        uint256 old = data.root;
        uint256 root;
        (index, root) = data.insert(depth, leaf, HASH_2);
        _recordRoot(tree, old, root, index + 1);
    }

    /// @dev Every root change goes through here. Zero never gets a time, so it is never known.
    function _recordRoot(V.Tree tree, uint256 old, uint256 root, uint256 size) internal {
        if (old != 0) replacedAt[tree][old] = block.timestamp;
        emit V.RootPublished(tree, root, size, block.timestamp);
    }

    // ---------------------------------------------------------------------------------------------
    // Checks for operations. Each one that takes a number looks at the field size first.
    // ---------------------------------------------------------------------------------------------

    function _requireNoteRoom() internal view {
        if (stateTree.isFull(STATE_DEPTH)) revert V.StateTreeFull();
    }

    /// @dev Accepts the current state root, or one replaced less than 30 minutes ago.
    function _requireStateRoot(uint256 root) internal view {
        requireField(root);
        V.RootRecord memory record = _requireKnown(V.Tree.State, root);
        if (record.retiredAt != 0 && block.timestamp >= record.retiredAt + STATE_ROOT_WINDOW) {
            revert V.StateRootExpired(root, record.retiredAt);
        }
    }

    /// @dev Accepts every root the keystore ever had.
    function _requireKeystoreRoot(uint256 root) internal view {
        requireField(root);
        _requireKnown(V.Tree.Keystore, root);
    }

    /// @dev Accepts the current approved root only. While it is zero, every root below
    /// the field size gets `NothingApproved`, zero and unknown ones too, because a new proof wouldn't
    /// help.
    function _requireApprovedRoot(uint256 root) internal view {
        requireField(root);
        if (approvedRoot == 0) revert V.NothingApproved();
        if (_requireKnown(V.Tree.Approved, root).retiredAt != 0) {
            revert V.ApprovedRootReplaced(root);
        }
    }

    function _requireKnown(V.Tree tree, uint256 root)
        private
        view
        returns (V.RootRecord memory record)
    {
        record = _rootRecord(tree, root);
        if (!record.known) revert V.UnknownRoot(tree, root);
    }

    // ---------------------------------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------------------------------

    /// @dev Never reverts. Zero is never known, and neither is a value at or above the field size,
    /// because no such root is ever stored.
    function _rootRecord(V.Tree tree, uint256 root) internal view returns (V.RootRecord memory) {
        if (root == 0) return V.RootRecord(false, 0);
        if (root == _currentRoot(tree)) return V.RootRecord(true, 0);
        uint256 time = replacedAt[tree][root];
        return V.RootRecord(time != 0, time);
    }

    function _currentRoot(V.Tree tree) private view returns (uint256) {
        if (tree == V.Tree.State) return stateTree.root;
        if (tree == V.Tree.Keystore) return keystoreTree.root;
        return approvedRoot;
    }
}
