// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-034
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {TestUsdc} from "./TestUsdc.sol";
import {VaultHarness} from "./VaultBase.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice Calls whose proof is valid but that the vault must still refuse, and what happens when someone
/// else sends a call. Each refusal compares every slot, and the same proof works afterwards.
contract ReusedProofsTest is VaultModel {
    function invalidProof() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(V.InvalidProof.selector);
    }

    /// @dev Everything before `id` in the main line, at the time of `id`.
    function before(Id id) internal {
        runTo(Id(uint256(id) - 1));
        vm.warp(timeOf(id));
    }

    // ---------------------------------------------------------------------------------------------
    // USDC misbehaves
    // ---------------------------------------------------------------------------------------------

    /// @param skip How many transfers of the call work first.
    /// @param moved What those transfers change in the vault's balance.
    function badTransfer(
        Id id,
        uint256 skip,
        address from,
        address to,
        uint256 amount,
        int256 moved
    ) internal {
        before(id);
        // One more unit than the vault owes, or USDC itself refuses to move too much.
        usdc.mint(VAULT, 1);
        money[VAULT] += 1;
        uint256 left = usdc.balanceOf(from);
        uint256 arrived = usdc.balanceOf(to);
        if (from == VAULT) left = uint256(int256(left) + moved);
        for (uint256 i = 1; i < 7; i++) {
            TestUsdc.Mode mode = TestUsdc.Mode(i);
            bytes memory error_ = abi.encodeWithSelector(V.TransferFailed.selector);
            if (mode == TestUsdc.Mode.MoveLess) {
                error_ = inexact(from, left - amount, left - amount + 1);
            } else if (mode == TestUsdc.Mode.MoveMore) {
                error_ = inexact(from, left - amount, left - amount - 1);
            } else if (mode == TestUsdc.Mode.ArriveLess) {
                error_ = inexact(to, arrived + amount, arrived + amount - 1);
            } else if (mode == TestUsdc.Mode.MoveNothing) {
                error_ = inexact(from, left - amount, left);
            }
            usdc.setMode(mode, skip);
            refuse(id, error_);
        }
        usdc.setMode(TestUsdc.Mode.Normal, 0);
        accept(id);
    }

    function inexact(address account, uint256 expected, uint256 actual)
        internal
        pure
        returns (bytes memory)
    {
        return abi.encodeWithSelector(V.InexactTransfer.selector, account, expected, actual);
    }

    function testBadTransferFromTheFunder() external {
        badTransfer(Id.D1, 0, FUNDER, VAULT, 100.01e6, 0);
    }

    function testBadTransferOfADepositFee() external {
        badTransfer(Id.D1, 1, VAULT, FEE_RECIPIENT, 0.01e6, 100.01e6);
    }

    function testBadTransferToTheDestination() external {
        badTransfer(Id.W1, 0, VAULT, DESTINATION, 30e6, 0);
    }

    function testBadTransferOfAWithdrawalFee() external {
        badTransfer(Id.W1, 1, VAULT, FEE_RECIPIENT, 0.5e6, -30e6);
    }

    function testBadTransferToTheOwner() external {
        badTransfer(Id.P2, 0, VAULT, OWNER_A, 19.75e6, 0);
    }

    function testBadTransferOfAReturnFee() external {
        badTransfer(Id.P2, 1, VAULT, FEE_RECIPIENT, 0.25e6, -19.75e6);
    }

    function testNoAllowanceOrBalance() external {
        before(Id.D2);
        vm.prank(FUNDER);
        usdc.approve(VAULT, 50e6 - 1);
        refuse(Id.D2, abi.encodeWithSignature("Error(string)", "allowance"));
        vm.prank(FUNDER);
        usdc.approve(VAULT, 50e6);
        uint256 all = usdc.balanceOf(FUNDER);
        vm.prank(FUNDER);
        usdc.transfer(STRANGER, all - 50e6 + 1);
        money[FUNDER] = 50e6 - 1;
        money[STRANGER] = all - 50e6 + 1;
        refuse(Id.D2, abi.encodeWithSignature("Error(string)", "balance"));
        usdc.mint(FUNDER, 1);
        money[FUNDER] = 50e6;
        accept(Id.D2);
        eq(usdc.balanceOf(FUNDER), 0, "the last unit");
    }

    /// @dev USDC calls the vault back during a real call. During W1, the calls W4 and P2 would work.
    function testNoCallFromInside() external {
        before(Id.D1);
        callBack(Id.D1);
        accept(Id.D1);
        vm.warp(timeOf(Id.D2));
        accept(Id.D2);
        accept(Id.AP1);
        accept(Id.D3);
        callBack(Id.W1);
        callBack(Id.P2);
    }

    function callBack(Id id) internal {
        Id[7] memory inside = [Id.R2, Id.AP1, Id.D4, Id.W5, Id.W4, Id.P2, Id.P3];
        for (uint256 i; i < inside.length; i++) {
            uint256 one = vm.snapshotState();
            usdc.setMode(TestUsdc.Mode.CallBack, 0);
            usdc.setCall(VAULT, dataOf(inside[i]));
            accept(id);
            require(!usdc.callSucceeded(), "ran inside");
            require(
                keccak256(usdc.callAnswer())
                    == keccak256(abi.encodeWithSelector(GaleonVault.ReentrantCall.selector)),
                "another error"
            );
            vm.revertToState(one);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Changed calls
    // ---------------------------------------------------------------------------------------------

    function testEveryChangeOfADeposit() external {
        before(Id.D1);
        for (uint256 i; i < DEPOSIT_CHANGES; i++) {
            DepositCall memory c = depositCall(Id.D1);
            change(c, i);
            refuse(FUNDER, encode(c), invalidProof());
        }
        accept(Id.D1);
    }

    function testEveryChangeOfAWithdrawal() external {
        before(Id.W1);
        for (uint256 i; i < 9; i++) {
            WithdrawCall memory c = withdrawCall(Id.W1);
            change(c, i);
            refuse(STRANGER, encode(c), invalidProof());
        }
        // Another root that the vault accepts.
        WithdrawCall memory w = withdrawCall(Id.W1);
        w.roots.state = stateLeaves[0]; // the root after D1
        refuse(STRANGER, encode(w), invalidProof());
        w = withdrawCall(Id.W1);
        w.roots.keystore = keystoreLeaves[0]; // the root after R1
        refuse(STRANGER, encode(w), invalidProof());
        // A payment turned into a private one, which has no amount to bind.
        w = withdrawCall(Id.W1);
        (w.terms.amountOut, w.terms.fee) = (0, 0);
        (w.terms.destination, w.terms.feeRecipient) = (address(0), address(0));
        refuse(STRANGER, encode(w), invalidProof());
        accept(Id.W1);
    }

    /// @dev The owner signs each changed call again, so that only the proof is wrong.
    function testEveryChangeOfAReturn() external {
        before(Id.P2);
        for (uint256 i; i < RETURN_CHANGES; i++) {
            if (i == 1 || i == 2 || i == 3) continue; // below, with values that get to the proof
            ReturnCall memory c = returnCall(Id.P2);
            change(c, i);
            c.signature = signReturn(A, c);
            refuse(STRANGER, encode(c), invalidProof());
        }
        ReturnCall memory r = returnCall(Id.P2);
        r.terms.commitment = signals(Id.D1)[0];
        refuse(STRANGER, encode(r), invalidProof());
        r = returnCall(Id.P2);
        r.terms.keystoreRoot = keystoreLeaves[0];
        refuse(STRANGER, encode(r), invalidProof());
        r = returnCall(Id.P2);
        r.terms.owner = OWNER_B;
        r.signature = signReturn(B, r);
        refuse(STRANGER, encode(r), invalidProof());
        // What only the signature covers.
        for (uint256 i = RETURN_CHANGES; i < SIGNED_CHANGES; i++) {
            r = returnCall(Id.P2);
            change(r, i);
            refuse(STRANGER, encode(r), abi.encodeWithSelector(V.InvalidSignature.selector));
        }
        accept(Id.P2);
    }

    /// @dev Every signature has a second form with a high `s`, which the vault doesn't take.
    function testRefusesARegistrationWithTheHighS() external {
        vm.warp(timeOf(Id.R1));
        RegisterCall memory c = registerCall(Id.R1);
        bytes32 digest = Bindings.registerDigest(vaultId(VAULT), c.message);
        c.signature = withHighS(c.signature, digest);
        refuse(STRANGER, encode(c), abi.encodeWithSelector(V.InvalidSignature.selector));
        accept(Id.R1);
    }

    function testRefusesAReturnWithTheHighS() external {
        before(Id.P2);
        ReturnCall memory c = returnCall(Id.P2);
        bytes32 digest = Bindings.publicReturnDigest(
            vaultId(VAULT), c.nullifier, c.terms.fee, c.terms.feeRecipient, c.terms.deadline
        );
        c.signature = withHighS(c.signature, digest);
        refuse(STRANGER, encode(c), abi.encodeWithSelector(V.InvalidSignature.selector));
        accept(Id.P2);
    }

    /// @dev A proof is tied to one chain.
    function testAnotherChain() external {
        before(Id.D1);
        vm.chainId(1);
        refuse(Id.D1, invalidProof());
        vm.chainId(CHAIN);
        accept(Id.D1);
        vm.warp(timeOf(Id.D2));
        accept(Id.D2);
        accept(Id.AP1);
        vm.chainId(1);
        refuse(Id.W1, invalidProof());
        vm.chainId(CHAIN);
        accept(Id.W1);
    }

    /// @dev Another vault with the same settings and the same roots.
    function testAnotherVault() external {
        VaultHarness other = newHarness();
        WithdrawCall memory c = withdrawCall(Id.W1);
        other.setRoot(V.Tree.State, c.roots.state);
        other.setRoot(V.Tree.Keystore, c.roots.keystore);
        vm.prank(PUBLISHER);
        other.publishApprovals(c.roots.approved, 2);
        vm.prank(FUNDER);
        usdc.approve(address(other), type(uint256).max);
        Id[2] memory calls = [Id.D1, Id.W1];
        for (uint256 i; i < 2; i++) {
            bytes memory data = dataOf(calls[i]);
            bytes32 state = fingerprint(other);
            vm.prank(senderOf(calls[i]));
            (bool accepted, bytes memory answer) = address(other).call(data);
            require(!accepted && keccak256(answer) == keccak256(invalidProof()), "proof");
            require(fingerprint(other) == state, "something changed");
        }
    }

    // ---------------------------------------------------------------------------------------------
    // The same call again
    // ---------------------------------------------------------------------------------------------

    function testTheSameCallTwice() external {
        Id[7] memory twice = [Id.R1, Id.D1, Id.W1, Id.W2, Id.W3, Id.P1, Id.P2];
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            accept(id);
            for (uint256 j; j < twice.length; j++) {
                if (twice[j] == id) refuse(id, finalError(id));
            }
        }
        // And at the very end, with everything spent.
        for (uint256 j; j < twice.length; j++) {
            refuse(twice[j], finalError(twice[j]));
        }
    }

    function finalError(Id id) internal view returns (bytes memory) {
        if (id == Id.R1) return abi.encodeWithSelector(V.OwnerAlreadyRegistered.selector, OWNER_A);
        bytes4 error_ =
            isDeposit(id) ? V.CommitmentAlreadyUsed.selector : V.NullifierAlreadySpent.selector;
        return abi.encodeWithSelector(error_, signals(id)[0]);
    }

    function testApprovalsChange() external {
        before(Id.W1);
        publish(77, 1);
        refuse(Id.W1, abi.encodeWithSelector(V.ApprovedRootReplaced.selector, approvedRootOf()));
        publish(0, 0);
        refuse(Id.W1, abi.encodeWithSelector(V.NothingApproved.selector));
        // Approved again, the same proof works.
        accept(Id.AP1);
        accept(Id.W1);
    }

    function publish(uint256 root, uint256 size) internal {
        (bool accepted,) = send(PUBLISHER, abi.encodeCall(V.publishApprovals, (root, size)));
        require(accepted, "refused");
        followApprovals(root, size);
    }

    // ---------------------------------------------------------------------------------------------
    // Someone else sends it
    // ---------------------------------------------------------------------------------------------

    /// @dev A copied call pays the same people, whoever sends it. `accept` compares every balance.
    function testACopiedCallPaysTheSamePeople() external {
        Id[6] memory open = [Id.R1, Id.R2, Id.W1, Id.W2, Id.W3, Id.P2];
        address[4] memory copiers = [DEPLOYER, PUBLISHER, FUNDER, FEE_RECIPIENT];
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            for (uint256 j; j < open.length; j++) {
                if (open[j] != id) continue;
                for (uint256 k; k < copiers.length; k++) {
                    uint256 start = vm.snapshotState();
                    accept(copiers[k], id);
                    refuse(id, isRegister(id) ? registeredError(id) : finalError(id));
                    vm.revertToState(start);
                }
            }
            accept(id);
        }
    }

    function registeredError(Id id) internal pure returns (bytes memory) {
        address owner = id == Id.R1 ? OWNER_A : OWNER_B;
        return abi.encodeWithSelector(V.OwnerAlreadyRegistered.selector, owner);
    }

    /// @dev These name their sender, so a copy is refused.
    function testACopiedDepositOrOwnReturnIsRefused() external {
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (isDeposit(id)) {
                bytes memory error_ = abi.encodeWithSelector(V.CallerNotFunder.selector, STRANGER);
                refuse(STRANGER, dataOf(id), error_);
            }
            if (id == Id.P1) {
                bytes memory error_ = abi.encodeWithSelector(V.CallerNotOwner.selector, STRANGER);
                refuse(STRANGER, dataOf(id), error_);
            }
            accept(id);
        }
    }

    /// @dev The copier puts itself in every place that is paid.
    function testACopierCantPayItself() external {
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (id == Id.W1 || id == Id.W3) {
                WithdrawCall memory c = withdrawCall(id);
                c.terms.destination = STRANGER;
                refuse(STRANGER, encode(c), invalidProof());
                c = withdrawCall(id);
                c.terms.feeRecipient = STRANGER;
                refuse(STRANGER, encode(c), invalidProof());
            }
            if (id == Id.W2) {
                WithdrawCall memory c = withdrawCall(id);
                (c.terms.destination, c.terms.amountOut) = (STRANGER, 1);
                refuse(STRANGER, encode(c), invalidProof());
            }
            if (id == Id.P2) {
                ReturnCall memory c = returnCall(id);
                c.terms.owner = STRANGER;
                bytes memory error_ = abi.encodeWithSelector(V.InvalidSignature.selector);
                refuse(STRANGER, encode(c), error_);
                c.signature = signReturn(7, c); // the stranger's own key
                refuse(STRANGER, encode(c), invalidProof());
                c = returnCall(id);
                c.terms.feeRecipient = STRANGER;
                refuse(STRANGER, encode(c), error_);
                c.signature = "";
                (c.terms.fee, c.terms.owner) = (0, STRANGER);
                refuse(STRANGER, encode(c), invalidProof());
            }
            accept(id);
        }
    }
}
