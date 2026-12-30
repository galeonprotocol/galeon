// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-033
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {Vm} from "./TreeBase.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice Real proofs against the real verifiers: the main line in order, then its four branches. After
/// each call, `VaultModel` compares every event with its order, balances, roots, sizes, running hashes
/// and the total owed.
contract MainLineTest is VaultModel {
    function step(Id id, uint256 owedAfter) internal {
        vm.warp(timeOf(id));
        accept(id);
        eq(vault.totalOwed(), owedAfter, "owed after");
    }

    function testMainLine() external {
        step(Id.R1, 0);
        step(Id.R2, 0);
        step(Id.D1, 100e6);
        step(Id.D2, 150e6);
        step(Id.AP1, 150e6);
        step(Id.W1, 119.5e6);
        step(Id.W2, 119.5e6);
        step(Id.W3, 69.5e6);
        step(Id.D3, 89.5e6);
        step(Id.P1, 20e6);
        step(Id.P2, 0);
        rebuild();

        // What everyone ends up with, written by hand.
        eq(usdc.balanceOf(FUNDER), 20_000e6 - 170.01e6, "funder");
        eq(usdc.balanceOf(DESTINATION), 80e6, "destination");
        eq(usdc.balanceOf(FEE_RECIPIENT), 0.76e6, "fees");
        eq(usdc.balanceOf(OWNER_A), 19.75e6, "owner A");
        eq(usdc.balanceOf(OWNER_B), 69.5e6, "owner B");
        eq(usdc.balanceOf(VAULT) + usdc.balanceOf(STRANGER), 0, "nobody else");
        V.Summary memory s = vault.summary();
        eq(s.state.size, 6, "notes");
        eq(s.keystore.size, 2, "owners");
        eq(s.spentCount, 5, "spent");
    }

    function testOwnerRecords() external {
        runTo(Id.R2);
        for (uint256 i; i < 2; i++) {
            RegisterCall memory c = registerCall(Id(i));
            V.OwnerRecord memory record = vault.ownerRecord(c.message.owner);
            require(record.registered && record.viewingKey == c.message.viewingKey, "record");
            eq(record.nullifyingKeyHash, c.message.nullifyingKeyHash, "nullifying key");
            eq(record.authDigest, c.message.authDigest, "digest");
            eq(record.nonce, 1, "nonce");
        }
    }

    /// @dev A withdrawal made against the state root that W1 replaces.
    function testReplacedStateRoot() external {
        runTo(Id.W1);
        uint256 start = vm.snapshotState();
        vm.warp(timeOf(Id.W1) + 30 minutes - 1);
        accept(Id.W4);
        rebuild();
        vm.revertToState(start);
        vm.warp(timeOf(Id.W1) + 30 minutes);
        refuse(
            Id.W4,
            abi.encodeWithSelector(
                V.StateRootExpired.selector, withdrawCall(Id.W4).roots.state, timeOf(Id.W1)
            )
        );
    }

    function testFeeTakesTheWholeAmount() external {
        runTo(Id.AP1);
        uint256 start = vm.snapshotState();
        vm.warp(timeOf(Id.W1));
        accept(Id.W5);
        rebuild();
        eq(usdc.balanceOf(DESTINATION), 0, "destination");
        eq(usdc.balanceOf(FEE_RECIPIENT), 30.51e6, "fees");
        // W1 has another valid proof for the same note, in both orders.
        refuse(Id.W1, spentError(Id.W1));
        vm.revertToState(start);
        vm.warp(timeOf(Id.W1));
        accept(Id.W1);
        refuse(Id.W5, spentError(Id.W5));
    }

    /// @dev Withdrawals and public returns share one set of nullifiers.
    function testReturnAgainstAPastKeystoreRoot() external {
        runTo(Id.AP1);
        uint256 start = vm.snapshotState();
        vm.warp(timeOf(Id.W1));
        accept(Id.P3);
        rebuild();
        refuse(Id.W1, spentError(Id.W1));
        vm.revertToState(start);
        vm.warp(timeOf(Id.W1));
        accept(Id.W1);
        refuse(Id.P3, spentError(Id.P3));
    }

    /// @dev Without a fee, the vault may be the fee recipient, and it is paid nothing. P3 can show it with a
    /// real proof, because the proof of a public return doesn't cover the fee recipient.
    function testTheVaultAsRecipientOfNoFee() external {
        runTo(Id.AP1);
        vm.warp(timeOf(Id.W1));
        ReturnCall memory c = returnCall(Id.P3);
        c.terms.feeRecipient = VAULT;
        (bool accepted,) = send(OWNER_A, encode(c));
        require(accepted, "refused");
        // USDC moved once, from the vault to the owner, and it was the whole value.
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 transfers;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].emitter == USDC) transfers++;
        }
        eq(transfers, 1, "transfers");
        eq(usdc.balanceOf(OWNER_A), 100e6, "owner A");
        eq(usdc.balanceOf(VAULT), 50e6, "vault");
        eq(usdc.balanceOf(FEE_RECIPIENT), 0.01e6, "only the fee of D1");
        eq(vault.totalOwed(), 50e6, "owed");
    }

    /// @dev The owner alone, without a fee or a signature. The proof doesn't cover the deadline either, so P3
    /// works with any: none, one that has passed, the current time and one 30 minutes ahead.
    function testTheOwnerAloneHasNoDeadline() external {
        runTo(Id.AP1);
        vm.warp(timeOf(Id.W1));
        uint256[4] memory deadlines =
            [0, block.timestamp - 1, block.timestamp, block.timestamp + 30 minutes];
        for (uint256 i; i < deadlines.length; i++) {
            uint256 start = vm.snapshotState();
            ReturnCall memory c = returnCall(Id.P3);
            c.terms.deadline = deadlines[i];
            eq(c.signature.length + c.terms.fee, 0, "signature and fee");
            (bool accepted,) = send(OWNER_A, encode(c));
            require(accepted, "refused");
            eq(usdc.balanceOf(OWNER_A), 100e6, "owner A");
            require(vault.isSpent(c.nullifier), "not spent");
            vm.revertToState(start);
        }
    }

    function testDepositReachesTheCap() external {
        runTo(Id.R2);
        vm.warp(timeOf(Id.D1));
        accept(Id.D4);
        rebuild();
        eq(vault.totalOwed(), CAP, "at the cap");
        refuse(Id.D1, abi.encodeWithSelector(V.CapExceeded.selector, 100e6, 0));
    }

    function spentError(Id id) internal view returns (bytes memory) {
        return abi.encodeWithSelector(V.NullifierAlreadySpent.selector, signals(id)[0]);
    }
}
