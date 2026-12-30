// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-039
pragma solidity 0.8.39;

import {TestUsdc} from "./TestUsdc.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice The test USDC, which can also block an address and pause. Here a blocked address can't send,
/// receive or move USDC for someone else. The errors aren't those of the real USDC.
contract BlockingUsdc is TestUsdc {
    mapping(address account => bool) public isBlocked;
    bool public paused;

    function setBlocked(address account, bool value) external {
        isBlocked[account] = value;
    }

    function setPaused(bool value) external {
        paused = value;
    }

    function _transfer(address from, address to, uint256 amount) internal override returns (bool) {
        require(!paused, "paused");
        require(!isBlocked[msg.sender] && !isBlocked[from] && !isBlocked[to], "blocked");
        return super._transfer(from, to, amount);
    }
}

/// @notice A blocked address stops only the calls that move its money. Everyone else is still paid, and a
/// refused proof works once the block ends.
contract BlockedUsdcTest is VaultModel {
    BlockingUsdc blocking;

    function newUsdc() internal override returns (TestUsdc) {
        blocking = new BlockingUsdc();
        return blocking;
    }

    function blocked() internal pure returns (bytes memory) {
        return abi.encodeWithSignature("Error(string)", "blocked");
    }

    function isPaused() internal pure returns (bytes memory) {
        return abi.encodeWithSignature("Error(string)", "paused");
    }

    /// @dev Notes 1 (owner A), 2 (owner B) and 6 (owner A), with the labels of 1 and 2 approved.
    function threeNotes() internal {
        runTo(Id.AP1);
        vm.warp(timeOf(Id.W1));
        accept(Id.D3);
    }

    /// @dev Tries one call on its own and goes back.
    function tryAlone(Id id, bool expected, bytes memory error_) internal {
        uint256 start = vm.snapshotState();
        if (expected) accept(id);
        else refuse(id, error_);
        vm.revertToState(start);
    }

    function testABlockedDestination() external {
        threeNotes();
        blocking.setBlocked(DESTINATION, true);
        tryAlone(Id.W1, false, blocked());
        tryAlone(Id.W4, false, blocked());
        tryAlone(Id.P2, true, "");
        tryAlone(Id.P3, true, "");
        // W5 pays only the fee recipient.
        tryAlone(Id.W5, true, "");
        blocking.setBlocked(DESTINATION, false);
        accept(Id.W1);
        accept(Id.W4);
        rebuild();
    }

    function testABlockedFeeRecipient() external {
        threeNotes();
        blocking.setBlocked(FEE_RECIPIENT, true);
        refuse(Id.W1, blocked());
        refuse(Id.W5, blocked());
        refuse(Id.P2, blocked());
        // Owner B is still paid, and owner A too without a fee.
        accept(Id.W4);
        tryAlone(Id.P3, true, "");
        blocking.setBlocked(FEE_RECIPIENT, false);
        accept(Id.W1);
        accept(Id.P2);
        rebuild();
    }

    function testABlockedOwner() external {
        threeNotes();
        blocking.setBlocked(OWNER_A, true);
        refuse(Id.P2, blocked());
        refuse(Id.P3, blocked());
        // A withdrawal pays another address, so the vault can't tell that it is owner A's.
        accept(Id.W1);
        accept(Id.W4);
        blocking.setBlocked(OWNER_A, false);
        accept(Id.P2);
        rebuild();
    }

    function testABlockedFunder() external {
        runTo(Id.D1);
        vm.warp(timeOf(Id.D2));
        blocking.setBlocked(FUNDER, true);
        refuse(Id.D2, blocked());
        tryAlone(Id.P3, true, "");
        blocking.setBlocked(FUNDER, false);
        accept(Id.D2);
        rebuild();
    }

    function testABlockedRecipientOfADepositFee() external {
        runTo(Id.R2);
        vm.warp(timeOf(Id.D1));
        blocking.setBlocked(FEE_RECIPIENT, true);
        refuse(Id.D1, blocked());
        tryAlone(Id.D2, true, "");
        blocking.setBlocked(FEE_RECIPIENT, false);
        accept(Id.D1);
        rebuild();
    }

    /// @dev Nothing leaves until it ends. What moves no USDC still works.
    function testTheVaultIsBlockedOrUsdcIsPaused() external {
        threeNotes();
        accept(Id.W1);
        for (uint256 i; i < 2; i++) {
            bytes memory error_ = i == 0 ? blocked() : isPaused();
            if (i == 0) blocking.setBlocked(VAULT, true);
            else blocking.setPaused(true);
            Id[2] memory stopped = [Id.W4, Id.P2];
            for (uint256 j; j < 2; j++) {
                refuse(stopped[j], error_);
            }
            tryAlone(Id.AP1, true, "");
            blocking.setBlocked(VAULT, false);
            blocking.setPaused(false);
        }
        accept(Id.W4);
        accept(Id.P2);
        rebuild();
    }

    function testPrivatePaymentsAndRegistrationsMoveNoUsdc() external {
        blocking.setPaused(true);
        blocking.setBlocked(VAULT, true);
        vm.warp(timeOf(Id.R1));
        accept(Id.R1);
        vm.warp(timeOf(Id.R2));
        accept(Id.R2);
        vm.warp(timeOf(Id.D1));
        refuse(Id.D1, isPaused());
        blocking.setPaused(false);
        refuse(Id.D1, blocked());
        blocking.setBlocked(VAULT, false);
        for (uint256 i = uint256(Id.D1); i <= uint256(Id.W1); i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
        vm.warp(timeOf(Id.W2));
        blocking.setPaused(true);
        accept(Id.W2);
        rebuild();
    }
}
