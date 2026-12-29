// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-035
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {VaultHarness} from "./VaultBase.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice The last accepted call at each limit in time, with a real proof, and the first refused one.
contract TimeLimitsTest is VaultModel {
    /// @dev The last second before the deadline, then the deadline itself.
    function testDeadlines() external {
        atDeadline(Id.R1);
        accept(Id.R1);
        accept(Id.R2);
        atDeadline(Id.D1);
        vm.warp(timeOf(Id.D1));
        accept(Id.D1);
        vm.warp(timeOf(Id.D2));
        accept(Id.D2);
        accept(Id.AP1);
        atDeadline(Id.W1);
        accept(Id.D3);
        atDeadline(Id.P2);
    }

    function atDeadline(Id id) internal {
        uint256 start = vm.snapshotState();
        vm.warp(DEADLINE - 1);
        accept(id);
        vm.revertToState(start);
        start = vm.snapshotState();
        vm.warp(DEADLINE);
        refuse(id, abi.encodeWithSelector(V.DeadlinePassed.selector, DEADLINE));
        vm.revertToState(start);
    }

    /// @dev Without a signature there is no deadline, and every past keystore root works.
    function testAReturnAYearLater() external {
        runTo(Id.D2);
        vm.warp(START + 365 days);
        accept(Id.P3);
    }

    /// @dev A signature counts when the owner sends the call too.
    function testTheOwnerSendsASignedReturn() external {
        runTo(Id.P1);
        accept(OWNER_A, Id.P2);
    }
}

/// @notice The last places, with real proofs. The harness is at the vault's fixed address and sets only
/// sizes, counters and roots, so every check and verifier is the real one.
contract LastPlacesTest is VaultModel {
    VaultHarness harness;

    function newCode() internal override returns (address) {
        return address(new VaultHarness(fixedValues));
    }

    function newVault() internal override returns (GaleonVault created) {
        created = super.newVault();
        harness = VaultHarness(address(created));
    }

    /// @dev Without the model, because these sizes don't come from calls.
    function works_(Id id, bool expected, bytes memory error_) internal {
        (bool accepted, bytes memory answer) = send(senderOf(id), dataOf(id));
        require(accepted == expected, expected ? "refused" : "accepted");
        if (!expected) require(keccak256(answer) == keccak256(error_), "another error");
    }

    function testLastApprovalPlace() external {
        harness.setDepositCount(2 ** 18 - 1);
        works_(Id.D1, true, "");
        works_(Id.D2, false, abi.encodeWithSelector(V.ApprovalPlacesFull.selector));
    }

    /// @dev A deposit that never gets approved uses a place too, and a return gives none back.
    function testReturnsFreeNoApprovalPlace() external {
        runTo(Id.R2);
        harness.setDepositCount(2 ** 18 - 1);
        works_(Id.D1, true, "");
        works_(Id.P3, true, "");
        works_(Id.D2, false, abi.encodeWithSelector(V.ApprovalPlacesFull.selector));
    }

    function testCapWithSomethingOwed() external {
        harness.setTotalOwed(CAP - 100e6);
        works_(Id.D1, true, "");
        eq(vault.totalOwed(), CAP, "at the cap");
        works_(Id.D2, false, abi.encodeWithSelector(V.CapExceeded.selector, 50e6, 0));
    }

    function testLastNoteIsADeposit() external {
        harness.setSize(V.Tree.State, 2 ** 22 - 1);
        works_(Id.D1, true, "");
        eq(vault.summary().state.size, 2 ** 22, "size");
        works_(Id.D2, false, abi.encodeWithSelector(V.StateTreeFull.selector));
    }

    function testLastNoteIsAWithdrawal() external {
        runTo(Id.AP1);
        harness.setSize(V.Tree.State, 2 ** 22 - 1);
        works_(Id.W1, true, "");
        works_(Id.W4, false, abi.encodeWithSelector(V.StateTreeFull.selector));
        // Money can still come back when the tree is full and nothing is approved.
        vm.prank(PUBLISHER);
        vault.publishApprovals(0, 0);
        works_(
            Id.P3,
            false,
            abi.encodeWithSelector(V.NullifierAlreadySpent.selector, signals(Id.P3)[0])
        );
    }

    function testReturnWithAFullTreeAndNothingApproved() external {
        runTo(Id.D2);
        harness.setSize(V.Tree.State, 2 ** 22);
        works_(Id.P3, true, "");
    }
}
