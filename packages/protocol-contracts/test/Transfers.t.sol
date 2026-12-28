// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-026
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {TestUsdc} from "./TestUsdc.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

/// @notice The vault's own transfer code with a USDC that misbehaves in one way at a time.
contract TransfersTest is VaultBase {
    VaultHarness target;

    function setUp() public override {
        super.setUp();
        target = newHarness();
        usdc.mint(FUNDER, 1000);
        usdc.mint(address(target), 1000);
        vm.prank(FUNDER);
        usdc.approve(address(target), type(uint256).max);
    }

    function balances(uint256 funder, uint256 held, uint256 destination) internal view {
        eq(usdc.balanceOf(FUNDER), funder, "funder");
        eq(usdc.balanceOf(address(target)), held, "vault");
        eq(usdc.balanceOf(DESTINATION), destination, "destination");
    }

    function inexact(address account, uint256 expected, uint256 actual)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodeWithSelector(V.InexactTransfer.selector, account, expected, actual);
    }

    /// @dev USDC writes before the vault refuses, so these check that the writes are undone.
    function refusePull(bytes memory error_, bool writes) internal {
        watch();
        expect(error_);
        target.pull(FUNDER, 100);
        require((nothingChanged() != 0) == writes, "writes");
    }

    function refusePay(bytes memory error_, bool writes) internal {
        watch();
        expect(error_);
        target.pay(DESTINATION, 100);
        require((nothingChanged() != 0) == writes, "writes");
    }

    function testRefusalsUndoEveryWrite() external {
        bytes memory failed = abi.encodeWithSelector(V.TransferFailed.selector);
        usdc.setMode(TestUsdc.Mode.ReturnFalse, 0);
        refusePull(failed, true); // the allowance
        refusePay(failed, false);
        usdc.setMode(TestUsdc.Mode.ReturnFalseAndMove, 0);
        refusePull(failed, true);
        refusePay(failed, true);
        usdc.setMode(TestUsdc.Mode.ArriveLess, 0);
        refusePull(inexact(address(target), 1100, 1099), true);
        refusePay(inexact(DESTINATION, 100, 99), true);
        balances(1000, 1000, 0);
    }

    /// @dev The comparison itself notices a change that stays.
    function testAChangeIsNoticed() external {
        vm.expectRevert(bytes("a slot changed"));
        this.payAndCompare();
    }

    function payAndCompare() external {
        watch();
        target.pay(DESTINATION, 100);
        nothingChanged();
    }

    function testExactTransfers() external {
        target.pull(FUNDER, 100);
        balances(900, 1100, 0);
        target.pay(DESTINATION, 40);
        balances(900, 1060, 40);
        // Nothing to pay means no call to USDC.
        usdc.setMode(TestUsdc.Mode.ReturnFalse, 0);
        target.pay(DESTINATION, 0);
        balances(900, 1060, 40);
    }

    function testRefusesAFalseAnswer() external {
        for (uint256 i = 1; i < 3; i++) {
            usdc.setMode(TestUsdc.Mode(i), 0); // with and without moving the money
            expect(abi.encodeWithSelector(V.TransferFailed.selector));
            target.pull(FUNDER, 100);
            expect(abi.encodeWithSelector(V.TransferFailed.selector));
            target.pay(DESTINATION, 100);
        }
        balances(1000, 1000, 0);
    }

    function testRefusesAnotherAmount() external {
        usdc.setMode(TestUsdc.Mode.MoveLess, 0);
        expect(inexact(FUNDER, 900, 901));
        target.pull(FUNDER, 100);
        expect(inexact(address(target), 900, 901));
        target.pay(DESTINATION, 100);

        usdc.setMode(TestUsdc.Mode.MoveMore, 0);
        expect(inexact(FUNDER, 900, 899));
        target.pull(FUNDER, 100);
        expect(inexact(address(target), 900, 899));
        target.pay(DESTINATION, 100);

        // Only the receiving side is wrong.
        usdc.setMode(TestUsdc.Mode.ArriveLess, 0);
        expect(inexact(address(target), 1100, 1099));
        target.pull(FUNDER, 100);
        expect(inexact(DESTINATION, 100, 99));
        target.pay(DESTINATION, 100);

        usdc.setMode(TestUsdc.Mode.MoveNothing, 0);
        expect(inexact(FUNDER, 900, 1000));
        target.pull(FUNDER, 100);
        expect(inexact(address(target), 900, 1000));
        target.pay(DESTINATION, 100);
        balances(1000, 1000, 0);
    }

    function testRefusalsOfUsdcItself() external {
        expect(abi.encodeWithSignature("Error(string)", "allowance"));
        target.pull(STRANGER, 1);
        expect(abi.encodeWithSignature("Error(string)", "balance"));
        target.pull(FUNDER, 1001);
    }

    /// @dev USDC calls the vault back during a transfer, once with each operation.
    function testNoOperationRunsDuringATransfer() external {
        V.DepositTerms memory deposit_;
        V.ProofRoots memory roots;
        V.WithdrawTerms memory withdraw_;
        V.PublicReturnTerms memory return_;
        bytes[] memory calls = new bytes[](5);
        calls[0] = abi.encodeCall(target.register, (OWNER_A, 1, 1, bytes32(uint256(1)), 0, 1, ""));
        calls[1] = abi.encodeCall(target.deposit, (deposit_, "", "", ""));
        calls[2] = abi.encodeCall(target.publishApprovals, (11, 1));
        calls[3] = abi.encodeCall(target.withdraw, (1, 1, roots, withdraw_, new bytes[](0), ""));
        calls[4] = abi.encodeCall(target.publicReturn, (1, return_, "", ""));
        usdc.setMode(TestUsdc.Mode.CallBack, 0);
        for (uint256 i; i < calls.length; i++) {
            usdc.setCall(address(target), calls[i]);
            for (uint256 way; way < 2; way++) {
                if (way == 0) target.pull(FUNDER, 10);
                else target.pay(DESTINATION, 10);
                require(!usdc.callSucceeded(), "ran");
                require(bytes4(usdc.callAnswer()) == GaleonVault.ReentrantCall.selector, "error");
            }
        }
    }
}
