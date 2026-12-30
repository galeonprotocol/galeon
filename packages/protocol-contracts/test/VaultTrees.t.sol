// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-011
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {TreeBase, TreeHarness} from "./TreeBase.sol";

/// @notice Tree roots against the wallet library's values and against a simple reference tree.
contract VaultTreesTest is TreeBase {
    V.Tree constant STATE = V.Tree.State;
    V.Tree constant KEYSTORE = V.Tree.Keystore;
    uint256 constant NOTE_TAG =
        19400509802338060149895130573397111920411781817193903632279402873440380504273;

    /// @dev One field of the 33 entries of a shared list.
    function values(string memory list, string memory name)
        internal
        view
        returns (uint256[] memory out)
    {
        out = new uint256[](33);
        for (uint256 i; i < 33; i++) {
            string memory key = string.concat(".", list, "[", vm.toString(i), "].", name);
            out[i] = this.readNumber("test/vectors/trees.json", key);
        }
    }

    function checkTree(V.Tree tree, uint256 root, uint256 size) internal view {
        (uint256 foundRoot, uint256 foundSize) = trees.summary(tree);
        eq(foundRoot, root, "root");
        eq(foundSize, size, "size");
    }

    function expectRoot(V.Tree tree, uint256 root, uint256 size) internal {
        vm.expectEmit(address(trees));
        emit V.RootPublished(tree, root, size, block.timestamp);
    }

    // ---------------------------------------------------------------------------------------------
    // Shared values
    // ---------------------------------------------------------------------------------------------

    function testStateRootsFrom1To33() external {
        uint256[] memory commitments = values("state", "commitment");
        uint256[] memory times = values("state", "timestamp");
        uint256[] memory leaves = values("state", "leaf");
        uint256[] memory roots = values("state", "root");
        for (uint256 i; i < 33; i++) {
            vm.warp(times[i]);
            expectRoot(STATE, roots[i], i + 1);
            (uint256 index,) = trees.addNote(commitments[i]);
            eq(index, i, "index");
            checkTree(STATE, roots[i], i + 1);
            eq(referenceRoot(leaves, 0, i + 1), roots[i], "reference");
        }
        checkTree(KEYSTORE, 0, 0);
    }

    function testKeystoreRootsFrom1To33() external {
        uint256[] memory owners = values("keystore", "owner");
        uint256[] memory keys = values("keystore", "nullifyingKeyHash");
        uint256[] memory digests = values("keystore", "authDigest");
        uint256[] memory leaves = values("keystore", "leaf");
        uint256[] memory roots = values("keystore", "root");
        for (uint256 i; i < 33; i++) {
            expectRoot(KEYSTORE, roots[i], i + 1);
            (uint256 index,) = trees.addKeys(address(uint160(owners[i])), keys[i], digests[i]);
            eq(index, i, "index");
            checkTree(KEYSTORE, roots[i], i + 1);
            eq(referenceRoot(leaves, 0, i + 1), roots[i], "reference");
        }
        checkTree(STATE, 0, 0);
    }

    function testStateLastPlace() external {
        string memory json = vm.readFile("test/vectors/trees.json");
        uint256 size = vm.parseJsonUint(json, ".lastPlace.state.sizeBefore");
        uint256 rootBefore = vm.parseJsonUint(json, ".lastPlace.state.rootBefore");
        uint256 rootAfter = vm.parseJsonUint(json, ".lastPlace.state.rootAfter");
        eq(size, 2 ** 22 - 1, "last place");
        placeLast(STATE, json, ".lastPlace.state.leftSiblings", size, rootBefore, 22);

        vm.warp(vm.parseJsonUint(json, ".lastPlace.state.timestamp"));
        uint256 commitment = vm.parseJsonUint(json, ".lastPlace.state.commitment");
        (uint256 index,) = trees.addNote(commitment);
        eq(index, size, "index");
        checkTree(STATE, rootAfter, 2 ** 22);
        trees.requireStateRoot(rootBefore);

        vm.expectRevert(abi.encodeWithSelector(V.StateTreeFull.selector));
        trees.addNote(1);
        checkTree(STATE, rootAfter, 2 ** 22);
        trees.addKeys(address(1), 1, 1);
    }

    function testKeystoreLastPlace() external {
        string memory json = vm.readFile("test/vectors/trees.json");
        uint256 size = vm.parseJsonUint(json, ".lastPlace.keystore.sizeBefore");
        uint256 rootBefore = vm.parseJsonUint(json, ".lastPlace.keystore.rootBefore");
        uint256 rootAfter = vm.parseJsonUint(json, ".lastPlace.keystore.rootAfter");
        eq(size, 2 ** 18 - 1, "last place");
        placeLast(KEYSTORE, json, ".lastPlace.keystore.leftSiblings", size, rootBefore, 18);

        (uint256 index,) = trees.addKeys(
            address(uint160(vm.parseJsonUint(json, ".lastPlace.keystore.owner"))),
            vm.parseJsonUint(json, ".lastPlace.keystore.nullifyingKeyHash"),
            vm.parseJsonUint(json, ".lastPlace.keystore.authDigest")
        );
        eq(index, size, "index");
        checkTree(KEYSTORE, rootAfter, 2 ** 18);
        trees.requireKeystoreRoot(rootBefore);

        vm.expectRevert(abi.encodeWithSelector(V.KeystoreFull.selector));
        trees.addKeys(address(1), 1, 1);
        checkTree(KEYSTORE, rootAfter, 2 ** 18);
        trees.addNote(1);
    }

    function testStateMiddle() external {
        middle(STATE, ".lastPlace.state.leftSiblings", 21);
    }

    function testKeystoreMiddle() external {
        middle(KEYSTORE, ".lastPlace.keystore.leftSiblings", 17);
    }

    /// @dev The insert that fills the left half, and the two after it. The full subtrees come from the
    /// wallet library, and the paths are hashed here. Left nodes that no insert has written hold junk.
    function middle(V.Tree tree, string memory key, uint256 levels) internal {
        uint256[] memory full = this.readNumbers("test/vectors/trees.json", key);
        eq(full.length, levels + 1, "siblings");
        uint256[] memory left = new uint256[](levels + 1);
        for (uint256 i; i < levels; i++) {
            left[i] = full[i];
        }
        left[levels] = random(3, 3);
        uint256 root = full[0];
        for (uint256 i = 1; i < levels; i++) {
            root = hash2.poseidon([full[i], root]);
        }
        trees.setTree(tree, root, 2 ** levels - 1, left);

        uint256 half = add(tree, 5);
        for (uint256 i; i < levels; i++) {
            half = hash2.poseidon([full[i], half]);
        }
        checkTree(tree, half, 2 ** levels);
        uint256 leaf = add(tree, 6);
        checkTree(tree, hash2.poseidon([half, leaf]), 2 ** levels + 1);
        uint256 next = add(tree, 7);
        checkTree(tree, hash2.poseidon([half, hash2.poseidon([leaf, next])]), 2 ** levels + 2);
    }

    /// @dev Checks the shared siblings and starting root by definition before storing them.
    function placeLast(
        V.Tree tree,
        string memory json,
        string memory key,
        uint256 size,
        uint256 root,
        uint256 depth
    ) internal {
        uint256[] memory left = vm.parseJsonUintArray(json, key);
        uint256[] memory full = fullRoots(left[0], depth);
        eq(left.length, depth, "siblings");
        for (uint256 i; i < depth; i++) {
            eq(left[i], full[i], "sibling");
        }
        eq(filledRoot(full, size, left[0]), root, "root before");
        trees.setTree(tree, root, size, left);
    }

    // ---------------------------------------------------------------------------------------------
    // Reference tree
    // ---------------------------------------------------------------------------------------------

    function testFuzzSmallTrees(uint256 seed, uint8 count) external {
        uint256 size = 1 + count % 48;
        uint256[] memory notes = new uint256[](size);
        uint256[] memory keys = new uint256[](size);
        for (uint256 i; i < size; i++) {
            uint256 value = random(seed, i);
            uint256 time = block.timestamp + value % 1 hours;
            vm.warp(time);
            notes[i] = hash3.poseidon([NOTE_TAG, value, time]);
            keys[i] = hash3.poseidon([uint256(uint160(value)), value, i]);
            trees.addNote(value);
            trees.addKeys(address(uint160(value)), value, i);
            if (i % 7 == 0 || i + 1 == size) {
                checkTree(STATE, referenceRoot(notes, 0, i + 1), i + 1);
                checkTree(KEYSTORE, referenceRoot(keys, 0, i + 1), i + 1);
            }
        }
    }

    /// @dev Two inserts from any size. Unused left nodes hold junk, so reading one breaks the root.
    /// The number of writes must stay the same at every size.
    function testFuzzAnyPlace(uint256 seed, uint256 place, bool keystore) external {
        uint256 depth = keystore ? 18 : 22;
        V.Tree tree = keystore ? KEYSTORE : STATE;
        uint256 index = 1 + place % (2 ** depth - 2);
        uint256[] memory full = fullRoots(random(seed, 0), depth);
        fill(tree, full, index, seed);

        vm.record();
        uint256 leaf = add(tree, random(seed, 1));
        (, bytes32[] memory writes) = vm.accesses(address(trees));
        require(writes.length <= 4, "writes");
        uint256 root = filledRoot(full, index + 1, leaf);
        checkTree(tree, root, index + 1);

        uint256 next = add(tree, random(seed, 2));
        checkTree(tree, twoLastRoot(full, index + 2, leaf, next), index + 2);
    }

    function fill(V.Tree tree, uint256[] memory full, uint256 size, uint256 seed) internal {
        uint256[] memory left = new uint256[](full.length);
        for (uint256 i; i < left.length; i++) {
            left[i] = size >> i & 1 == 1 ? full[i] : random(seed, 100 + i);
        }
        trees.setTree(tree, filledRoot(full, size, full[0]), size, left);
    }

    function add(V.Tree tree, uint256 value) internal returns (uint256 leaf) {
        if (tree == STATE) {
            trees.addNote(value);
            return hash3.poseidon([NOTE_TAG, value, block.timestamp]);
        }
        trees.addKeys(address(7), value, 8);
        return hash3.poseidon([uint256(7), value, 8]);
    }

    /// @dev `filledRoot` with two leaves of their own at the end.
    function twoLastRoot(uint256[] memory full, uint256 count, uint256 a, uint256 b)
        internal
        view
        returns (uint256)
    {
        if (count == 2) return hash2.poseidon([a, b]);
        uint256 level;
        while (2 ** (level + 1) < count) level++;
        uint256 rest = count - 2 ** level;
        // With one leaf on the right, `a` is the last leaf of the full left half.
        if (rest == 1) return hash2.poseidon([filledRoot(full, 2 ** level, a), b]);
        return hash2.poseidon([full[level], twoLastRoot(full, rest, a, b)]);
    }

    // ---------------------------------------------------------------------------------------------
    // Harness
    // ---------------------------------------------------------------------------------------------

    function testHarnessOnlyDeploysLocally() external {
        vm.chainId(84532);
        vm.expectRevert(abi.encodeWithSignature("Error(string)", "tests only"));
        new TreeHarness(hash2, hash3);
    }
}
