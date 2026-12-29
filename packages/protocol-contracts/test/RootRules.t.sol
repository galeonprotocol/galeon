// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-012
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {TreeBase} from "./TreeBase.sol";

/// @notice Which roots a proof may use, and which error each refusal gives.
contract RootRulesTest is TreeBase {
    uint256 constant START = 1800000000;

    function addNote(uint256 commitment) internal returns (uint256 root) {
        trees.addNote(commitment);
        (root,) = trees.summary(V.Tree.State);
    }

    function addKeys(uint256 key) internal returns (uint256 root) {
        trees.addKeys(address(1), key, 1);
        (root,) = trees.summary(V.Tree.Keystore);
    }

    function checkRecord(V.Tree tree, uint256 root, bool known, uint256 retiredAt) internal view {
        V.RootRecord memory record = trees.rootRecord(tree, root);
        require(record.known == known, "known");
        eq(record.retiredAt, retiredAt, "retiredAt");
    }

    function refuseState(uint256 root, uint256 retiredAt) internal {
        vm.expectRevert(abi.encodeWithSelector(V.StateRootExpired.selector, root, retiredAt));
        trees.requireStateRoot(root);
    }

    function unknown(V.Tree tree, uint256 root) internal {
        vm.expectRevert(abi.encodeWithSelector(V.UnknownRoot.selector, tree, root));
    }

    // ---------------------------------------------------------------------------------------------
    // State
    // ---------------------------------------------------------------------------------------------

    function testStateRootLimit() external {
        uint256 old = addNote(1);
        checkRecord(V.Tree.State, old, true, 0);

        // The current root never expires.
        vm.warp(START + 365 days);
        trees.requireStateRoot(old);

        uint256 replaced = block.timestamp;
        uint256 current = addNote(2);
        checkRecord(V.Tree.State, old, true, replaced);
        trees.requireStateRoot(old);

        vm.warp(replaced + 30 minutes - 1);
        trees.requireStateRoot(old);
        vm.warp(replaced + 30 minutes);
        refuseState(old, replaced);
        vm.warp(replaced + 30 minutes + 1);
        refuseState(old, replaced);

        trees.requireStateRoot(current);
        checkRecord(V.Tree.State, old, true, replaced);
    }

    function testTwoNotesInOneBlock() external {
        uint256 first = addNote(1);
        vm.warp(START + 100);
        uint256 second = addNote(2);
        uint256 third = addNote(3);
        require(second != third, "same root");

        // The middle root was current for no time at all, and still gets its 30 minutes.
        checkRecord(V.Tree.State, first, true, START + 100);
        checkRecord(V.Tree.State, second, true, START + 100);
        checkRecord(V.Tree.State, third, true, 0);
        vm.warp(START + 100 + 30 minutes - 1);
        trees.requireStateRoot(first);
        trees.requireStateRoot(second);
        vm.warp(START + 100 + 30 minutes);
        refuseState(first, START + 100);
        refuseState(second, START + 100);
        trees.requireStateRoot(third);
    }

    function testTwoOwnersInOneBlock() external {
        uint256 first = addKeys(1);
        uint256 second = addKeys(2);
        checkRecord(V.Tree.Keystore, first, true, START);
        checkRecord(V.Tree.Keystore, second, true, 0);
        trees.requireKeystoreRoot(first);
        trees.requireKeystoreRoot(second);
    }

    /// @dev The same commitment twice in one block gives equal leaves, and still two different roots.
    function testEqualLeaves() external {
        uint256 first = addNote(1);
        uint256 second = addNote(1);
        eq(second, hash2.poseidon([first, first]), "root");
        trees.requireStateRoot(first);
        trees.requireStateRoot(second);
    }

    function testStateRootComesBack() external {
        trees.forceStateRoot(11);
        vm.warp(START + 1 hours);
        trees.forceStateRoot(22);
        vm.warp(START + 2 hours);
        refuseState(11, START + 1 hours);

        // Current again, so its old time doesn't count.
        trees.forceStateRoot(11);
        checkRecord(V.Tree.State, 11, true, 0);
        vm.warp(START + 9 hours);
        trees.requireStateRoot(11);

        // Replaced again, so its 30 minutes start again.
        trees.forceStateRoot(33);
        checkRecord(V.Tree.State, 11, true, START + 9 hours);
        vm.warp(START + 9 hours + 30 minutes - 1);
        trees.requireStateRoot(11);
        vm.warp(START + 9 hours + 30 minutes);
        refuseState(11, START + 9 hours);
    }

    function testStateRootRepeats() external {
        trees.forceStateRoot(11);
        trees.forceStateRoot(11);
        checkRecord(V.Tree.State, 11, true, 0);
        vm.warp(START + 1 hours);
        trees.requireStateRoot(11);
    }

    /// @dev Random gaps between notes and random owners, then every root is checked against the rule.
    function testFuzzRootHistory(uint256 seed, uint16 wait) external {
        uint256[] memory stateRoots = new uint256[](12);
        uint256[] memory keystoreRoots = new uint256[](12);
        uint256[] memory times = new uint256[](13);
        for (uint256 i; i < 12; i++) {
            vm.warp(block.timestamp + random(seed, i) % 10 minutes);
            times[i] = block.timestamp;
            stateRoots[i] = addNote(random(seed, 100 + i));
            keystoreRoots[i] = addKeys(random(seed, 200 + i));
        }
        uint256 end = times[11] + wait % 1 hours;
        vm.warp(end);
        for (uint256 i; i < 12; i++) {
            trees.requireKeystoreRoot(keystoreRoots[i]);
            if (i < 11 && end - times[i + 1] >= 30 minutes) {
                refuseState(stateRoots[i], times[i + 1]);
            } else {
                trees.requireStateRoot(stateRoots[i]);
            }
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Keystore
    // ---------------------------------------------------------------------------------------------

    function testEveryPastKeystoreRoot() external {
        uint256[] memory roots = new uint256[](20);
        for (uint256 i; i < 20; i++) {
            vm.warp(START + i * 30 days);
            roots[i] = addKeys(i);
        }
        vm.warp(START + 3650 days);
        for (uint256 i; i < 20; i++) {
            trees.requireKeystoreRoot(roots[i]);
            checkRecord(V.Tree.Keystore, roots[i], true, i == 19 ? 0 : START + (i + 1) * 30 days);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Approved
    // ---------------------------------------------------------------------------------------------

    function refuseReplaced(uint256 root) internal {
        vm.expectRevert(abi.encodeWithSelector(V.ApprovedRootReplaced.selector, root));
        trees.requireApprovedRoot(root);
    }

    function refuseNothing(uint256 root) internal {
        vm.expectRevert(abi.encodeWithSelector(V.NothingApproved.selector));
        trees.requireApprovedRoot(root);
    }

    function testApprovedRootWorksOnlyWhileCurrent() external {
        vm.expectEmit(address(trees));
        emit V.RootPublished(V.Tree.Approved, 11, 1, START);
        trees.setApprovedRoot(11, 1);
        vm.warp(START + 365 days);
        trees.requireApprovedRoot(11);

        // No waiting time, not even in the same block.
        trees.setApprovedRoot(22, 2);
        refuseReplaced(11);
        trees.requireApprovedRoot(22);
        checkRecord(V.Tree.Approved, 11, true, START + 365 days);
        (uint256 root, uint256 size) = trees.summary(V.Tree.Approved);
        eq(root, 22, "root");
        eq(size, 2, "size");
    }

    function testApprovedRootComesBackAndRepeats() external {
        trees.setApprovedRoot(11, 1);
        trees.setApprovedRoot(22, 2);
        trees.setApprovedRoot(11, 1);
        trees.requireApprovedRoot(11);
        refuseReplaced(22);

        trees.setApprovedRoot(11, 1);
        trees.requireApprovedRoot(11);
        checkRecord(V.Tree.Approved, 11, true, 0);

        vm.warp(START + 5);
        trees.setApprovedRoot(22, 2);
        refuseReplaced(11);
        checkRecord(V.Tree.Approved, 11, true, START + 5);
    }

    function testZeroApprovedRootStopsEveryRoot() external {
        refuseNothing(0);
        refuseNothing(11);
        trees.setApprovedRoot(11, 1);
        trees.setApprovedRoot(0, 0);
        refuseNothing(0);
        refuseNothing(11);
        refuseNothing(99);
        refuseNothing(FIELD_SIZE - 1);
        checkRecord(V.Tree.Approved, 0, false, 0);
        checkRecord(V.Tree.Approved, 11, true, START);
        trees.setApprovedRoot(11, 1);
        trees.requireApprovedRoot(11);
        checkRecord(V.Tree.Approved, 0, false, 0);
    }

    function testApprovedSizeLimit() external {
        trees.setApprovedRoot(11, 2 ** 18);
        vm.expectRevert(abi.encodeWithSelector(V.TooManyApprovals.selector, 2 ** 18 + 1));
        trees.setApprovedRoot(22, 2 ** 18 + 1);
        checkApproved(11, 2 ** 18);
    }

    function checkApproved(uint256 root, uint256 size) internal view {
        (uint256 foundRoot, uint256 foundSize) = trees.summary(V.Tree.Approved);
        eq(foundRoot, root, "root");
        eq(foundSize, size, "size");
        checkRecord(V.Tree.Approved, root, root != 0, 0);
    }

    function refuseMismatch(uint256 root, uint256 size) internal {
        vm.expectRevert(abi.encodeWithSelector(V.ApprovedRootSizeMismatch.selector, root, size));
        trees.setApprovedRoot(root, size);
    }

    /// @dev While nothing is approved, and again while something is. A refusal changes nothing.
    function testApprovedRootAndSizeMustAgree() external {
        for (uint256 i; i < 2; i++) {
            (uint256 root, uint256 size) = trees.summary(V.Tree.Approved);
            refuseMismatch(22, 0);
            refuseMismatch(FIELD_SIZE - 1, 0);
            refuseMismatch(0, 1);
            // These sizes are over the limit too, and the mismatch comes first.
            refuseMismatch(0, 2 ** 18 + 1);
            refuseMismatch(0, FIELD_SIZE - 1);
            checkApproved(root, size);
            trees.setApprovedRoot(11, 1);
        }
        trees.setApprovedRoot(0, 0);
        checkApproved(0, 0);
    }

    // ---------------------------------------------------------------------------------------------
    // Field size
    // ---------------------------------------------------------------------------------------------

    function expectNotBelow(uint256 value) internal {
        vm.expectRevert(abi.encodeWithSelector(V.NotBelowFieldSize.selector, value));
    }

    /// @dev Each update breaks another rule too, and the field size still comes first.
    function testFieldSizeComesFirstInAnUpdate() external {
        expectNotBelow(FIELD_SIZE);
        trees.setApprovedRoot(FIELD_SIZE, 0);
        expectNotBelow(FIELD_SIZE);
        trees.setApprovedRoot(FIELD_SIZE, 2 ** 18 + 1);
        expectNotBelow(FIELD_SIZE);
        trees.setApprovedRoot(0, FIELD_SIZE);
        expectNotBelow(type(uint256).max);
        trees.setApprovedRoot(11, type(uint256).max);
        checkApproved(0, 0);
    }

    /// @dev Checks refuse a large root, also while nothing is approved. Reads say it isn't known.
    function testFieldSizeComesFirstInEveryRootCheck() external {
        refuseLargeRoot(FIELD_SIZE);
        refuseLargeRoot(type(uint256).max);
        uint256 state = addNote(1);
        uint256 keystore = addKeys(1);
        trees.setApprovedRoot(11, 1);
        refuseLargeRoot(FIELD_SIZE);
        // A current root plus the field size doesn't pass for that root.
        refuseLargeRoot(state + FIELD_SIZE);
        refuseLargeRoot(keystore + FIELD_SIZE);
        refuseLargeRoot(11 + FIELD_SIZE);
    }

    function refuseLargeRoot(uint256 root) internal {
        expectNotBelow(root);
        trees.requireStateRoot(root);
        expectNotBelow(root);
        trees.requireKeystoreRoot(root);
        expectNotBelow(root);
        trees.requireApprovedRoot(root);
        for (uint256 tree; tree < 3; tree++) {
            checkRecord(V.Tree(tree), root, false, 0);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Zero and unknown
    // ---------------------------------------------------------------------------------------------

    function testZeroAndUnknownRoots() external {
        // Empty trees: their root is zero, and still refused.
        refuseZeroAndUnknown();
        uint256 state = addNote(1);
        uint256 keystore = addKeys(1);
        trees.setApprovedRoot(11, 1);
        refuseZeroAndUnknown();
        unknown(V.Tree.Approved, 0);
        trees.requireApprovedRoot(0);
        unknown(V.Tree.Approved, 99);
        trees.requireApprovedRoot(99);

        // A root of one tree means nothing in another.
        unknown(V.Tree.State, keystore);
        trees.requireStateRoot(keystore);
        unknown(V.Tree.Keystore, state);
        trees.requireKeystoreRoot(state);
        unknown(V.Tree.Approved, state);
        trees.requireApprovedRoot(state);
    }

    /// @dev Zero is the root before the first leaf, but it never gets a time like a replaced root.
    function testZeroIsNeverStoredAsReplaced() external {
        addNote(1);
        addKeys(1);
        trees.setApprovedRoot(11, 1);
        trees.setApprovedRoot(0, 0);
        trees.setApprovedRoot(12, 1);
        for (uint256 i; i < 3; i++) {
            eq(trees.storedTime(V.Tree(i), 0), 0, "time of zero");
        }
        eq(trees.storedTime(V.Tree.Approved, 11), block.timestamp, "time of a real root");
    }

    function refuseZeroAndUnknown() internal {
        for (uint256 i; i < 2; i++) {
            uint256 root = i * 99;
            unknown(V.Tree.State, root);
            trees.requireStateRoot(root);
            unknown(V.Tree.Keystore, root);
            trees.requireKeystoreRoot(root);
            for (uint256 tree; tree < 3; tree++) {
                checkRecord(V.Tree(tree), root, false, 0);
            }
        }
    }
}
