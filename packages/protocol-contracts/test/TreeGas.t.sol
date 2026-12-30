// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-013
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {TreeBase} from "./TreeBase.sol";

/// @notice Compares the gas of one insert with `snapshots/TreeGas.json`: leaf hash, tree, root record
/// and event, without the 21,000 of a transaction. Each call is its own transaction, so storage
/// starts cold as on a real chain.
/// forge-config: default.isolate = true
contract TreeGasTest is TreeBase {
    function measure(V.Tree tree, uint256 index, string memory name) internal {
        uint256 depth = tree == V.Tree.State ? 22 : 18;
        uint256[] memory full = fullRoots(1, depth);
        // Left nodes that don't exist yet stay zero, so the first write to each has its full cost.
        uint256 used;
        while (used < depth && index >> used != 0) used++;
        uint256[] memory left = new uint256[](used);
        for (uint256 i; i < used; i++) {
            left[i] = full[i];
        }
        if (index != 0) trees.setTree(tree, filledRoot(full, index, 1), index, left);

        uint256 gasUsed;
        if (tree == V.Tree.State) (, gasUsed) = trees.addNote(2);
        else (, gasUsed) = trees.addKeys(address(1), 2, 3);
        vm.snapshotValue("TreeGas", name, gasUsed);
        // At most one hash per level plus a fixed part.
        require(gasUsed < 160_000 + depth * 30_000, "too much gas");
    }

    function testStateFirst() external {
        measure(V.Tree.State, 0, "state 1 first");
    }

    /// @dev About the 1,000th note.
    function testStateThousand() external {
        measure(V.Tree.State, 1002, "state 2 small tree, 7 hashes");
    }

    /// @dev Half of the 22 levels need a hash, which is the average over a full tree.
    function testStateTypical() external {
        measure(V.Tree.State, 0x155555, "state 3 typical, 11 hashes");
    }

    /// @dev Fills the left half: one hash less than the last place, but one new storage slot.
    function testStateHalfFull() external {
        measure(V.Tree.State, 2 ** 21 - 1, "state 4 half full, 21 hashes");
    }

    function testStateLast() external {
        measure(V.Tree.State, 2 ** 22 - 1, "state 5 last place, 22 hashes");
    }

    function testKeystoreFirst() external {
        measure(V.Tree.Keystore, 0, "keystore 1 first");
    }

    function testKeystoreThousand() external {
        measure(V.Tree.Keystore, 1002, "keystore 2 small tree, 7 hashes");
    }

    function testKeystoreTypical() external {
        measure(V.Tree.Keystore, 0x15555, "keystore 3 typical, 9 hashes");
    }

    function testKeystoreHalfFull() external {
        measure(V.Tree.Keystore, 2 ** 17 - 1, "keystore 4 half full, 17 hashes");
    }

    function testKeystoreLast() external {
        measure(V.Tree.Keystore, 2 ** 18 - 1, "keystore 5 last place, 18 hashes");
    }
}
