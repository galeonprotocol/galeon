// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-007
pragma solidity 0.8.39;

import {IPoseidon2} from "./Poseidon.sol";

/// @title Append-only LeanIMT
/// @notice A node with two children is the Poseidon hash of left and right. A node without a right
/// sibling moves up unchanged, so the root of a tree with one leaf is that leaf. An insert costs at
/// most one hash per level and three storage writes, whatever the number of leaves.
library LeanTree {
    /// @dev The deepest tree this library can hold.
    uint256 internal constant MAX_DEPTH = 22;

    struct Data {
        uint256 root; // zero while empty
        uint256 size;
        // For each level, the last complete subtree that is a left child. It is only read once its
        // right sibling has leaves, so an entry can be out of date but never used while it is.
        uint256[MAX_DEPTH] left;
    }

    function isFull(Data storage tree, uint256 depth) internal view returns (bool) {
        return tree.size >> depth != 0;
    }

    /// @notice Adds a leaf and returns its index and the new root.
    /// @dev The caller checks `isFull` first, and that the leaf is below the field size.
    /// @param depth At most `MAX_DEPTH`, and always the same for one tree.
    function insert(Data storage tree, uint256 depth, uint256 leaf, IPoseidon2 hasher)
        internal
        returns (uint256 index, uint256 root)
    {
        index = tree.size;
        root = leaf;

        // Each bit of the index says whether the path is a right child (1) or a left child (0).
        uint256 path = index;
        uint256 level;

        // While the path is a right child, the new leaf completes the subtree above it.
        for (; path & 1 == 1; path >>= 1) {
            root = hasher.poseidon([tree.left[level], root]);
            level++;
        }

        // The first left child is complete, so later leaves need it. In a full tree it is the root,
        // which never gets a sibling.
        if (level < depth) tree.left[level] = root;

        // Above it every subtree is still open: hash with the left siblings, or move up unchanged.
        for (; path != 0; path >>= 1) {
            if (path & 1 == 1) root = hasher.poseidon([tree.left[level], root]);
            level++;
        }

        tree.size = index + 1;
        tree.root = root;
    }
}
