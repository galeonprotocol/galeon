// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-036
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice Random sequences of the real calls in any order, mixed with changed calls, other senders,
/// approvals, gifts of USDC and time jumps. `works` in the model says beforehand if each real call must
/// be accepted. After every step, accepted or refused, the whole state is compared, which covers these
/// rules: the vault holds what it owes, nothing is spent or issued twice, the total owed is exact, a
/// refused call changes nothing, no key moves funds, and the events rebuild every root and running hash.
contract SequencesTest is VaultModel {
    uint256 constant STEPS = 30;
    uint256 constant SEQUENCES = 256;

    /// @dev What the sequences reached.
    struct Counts {
        uint256 deposits;
        uint256 withdrawals;
        uint256 publicReturns;
        uint256 registrations;
        uint256 approvals;
        uint256 refusedReal; // a real call at the wrong moment
        uint256 refusedChanged;
        uint256 refusedSender;
        uint256[15] accepted; // by call
        uint256[3] sequences; // how many had a deposit, a withdrawal, a return
    }

    event log_named_uint(string key, uint256 val);

    uint256 private seed;
    uint256 private next; // of the main line
    Counts private counts;

    function pick(uint256 below) private returns (uint256) {
        seed = uint256(keccak256(abi.encode(seed)));
        return seed % below;
    }

    /// @dev External, so that each sequence starts with empty memory.
    function run(uint256 start) public returns (Counts memory) {
        seed = start;
        // From an almost undisturbed main line to almost only noise.
        uint256 noise = 10 + pick(80);
        // The deposit that fills the vault only fits while nothing is owed.
        if (pick(8) == 0) real(Id.D4, FUNDER);
        for (uint256 i; i < STEPS; i++) {
            this.step(noise);
        }
        rebuild();
        if (counts.deposits != 0) counts.sequences[0] = 1;
        if (counts.withdrawals != 0) counts.sequences[1] = 1;
        if (counts.publicReturns != 0) counts.sequences[2] = 1;
        return counts;
    }

    function step(uint256 noise) external {
        if (pick(100) >= noise) {
            Id id = Id(next);
            next = (next + 1) % LINE;
            if (block.timestamp < timeOf(id)) vm.warp(timeOf(id));
            // Sometimes a branch spends the note instead.
            if (pick(4) == 0) {
                if (id == Id.W1) id = pick(2) == 0 ? Id.W5 : Id.P3;
                if (id == Id.W3) id = Id.W4;
            }
            real(id, senderOf(id));
            return;
        }
        uint256 kind = pick(100);
        if (kind < 35) {
            Id id = Id(pick(15));
            real(id, senderOf(id));
        } else if (kind < 65) {
            changed(Id(pick(15)));
        } else if (kind < 75) {
            otherSender(Id(pick(15)));
        } else if (kind < 85) {
            approvals();
        } else if (kind < 90) {
            uint256 amount = pick(1000e6);
            usdc.mint(VAULT, amount);
            money[VAULT] += amount;
            compare();
        } else if (kind < 97) {
            vm.warp(block.timestamp + pick(60));
        } else {
            uint256[3] memory jumps = [uint256(29 minutes), 31 minutes, 1 days];
            vm.warp(block.timestamp + jumps[pick(3)]);
        }
    }

    function real(Id id, address sender) private {
        bool expected = works(id);
        (bool accepted,) = send(sender, dataOf(id));
        require(accepted == expected, "the model says otherwise");
        if (!accepted) {
            counts.refusedReal++;
            compare();
            return;
        }
        follow(id);
        counts.accepted[uint256(id)]++;
        if (isDeposit(id)) counts.deposits++;
        else if (isReturn(id)) counts.publicReturns++;
        else if (isRegister(id)) counts.registrations++;
        else if (id == Id.AP1) counts.approvals++;
        else counts.withdrawals++;
    }

    function changed(Id id) private {
        bytes memory data;
        if (id == Id.AP1) return;
        if (isRegister(id)) {
            RegisterCall memory c = registerCall(id);
            uint256 which = pick(4);
            if (which == 0) c.message.nullifyingKeyHash ^= 1;
            if (which == 1) c.message.authDigest ^= 1;
            if (which == 2) c.message.viewingKey ^= bytes32(uint256(1));
            if (which == 3) c.message.owner = STRANGER;
            data = encode(c);
        } else if (isDeposit(id)) {
            DepositCall memory c = depositCall(id);
            change(c, pick(DEPOSIT_CHANGES));
            data = encode(c);
        } else if (isReturn(id)) {
            ReturnCall memory c = returnCall(id);
            change(c, pick(c.signature.length == 0 ? RETURN_CHANGES : SIGNED_CHANGES));
            data = encode(c);
        } else {
            WithdrawCall memory c = withdrawCall(id);
            change(c, pick(WITHDRAW_CHANGES));
            data = encode(c);
        }
        (bool accepted,) = send(senderOf(id), data);
        require(!accepted, "accepted a changed call");
        counts.refusedChanged++;
        compare();
    }

    /// @dev Anyone may send a registration, a withdrawal or a signed return. The others name a sender.
    function otherSender(Id id) private {
        address[4] memory senders = [DEPLOYER, PUBLISHER, DESTINATION, STRANGER];
        address sender = senders[pick(4)];
        if (sender == senderOf(id)) return;
        if (isDeposit(id) || id == Id.AP1 || id == Id.P1 || id == Id.P3) {
            (bool accepted,) = send(sender, dataOf(id));
            require(!accepted, "accepted another sender");
            counts.refusedSender++;
            compare();
        } else {
            real(id, sender);
        }
    }

    function approvals() private {
        uint256[3] memory roots = [uint256(0), 77, approvedRootOf()];
        uint256 root = roots[pick(3)];
        uint256 size = root == 0 ? 0 : 1 + pick(2 ** 18);
        (bool accepted,) = send(PUBLISHER, abi.encodeCall(V.publishApprovals, (root, size)));
        require(accepted, "approvals");
        followApprovals(root, size);
        counts.approvals++;
    }

    // ---------------------------------------------------------------------------------------------

    function testFuzzSequence(uint256 start) external {
        run(start);
    }

    /// @dev The same sequences every time, to know what they reach: about 40, or up to 256 with a larger
    /// `--gas-limit`. `forge test -vv` prints the counts.
    function testSequencesReachEveryOperation() external {
        Counts memory total;
        uint256 done;
        for (uint256 i; i < SEQUENCES && gasleft() > 100_000_000; i++) {
            done++;
            uint256 empty = vm.snapshotState();
            Counts memory one = this.run(i);
            vm.revertToState(empty);
            total.deposits += one.deposits;
            total.withdrawals += one.withdrawals;
            total.publicReturns += one.publicReturns;
            total.registrations += one.registrations;
            total.approvals += one.approvals;
            total.refusedReal += one.refusedReal;
            total.refusedChanged += one.refusedChanged;
            total.refusedSender += one.refusedSender;
            for (uint256 j; j < 15; j++) {
                total.accepted[j] += one.accepted[j];
            }
            for (uint256 j; j < 3; j++) {
                total.sequences[j] += one.sequences[j];
            }
        }
        emit log_named_uint("sequences", done);
        emit log_named_uint("sequences with a deposit", total.sequences[0]);
        emit log_named_uint("sequences with a withdrawal", total.sequences[1]);
        emit log_named_uint("sequences with a public return", total.sequences[2]);
        emit log_named_uint("accepted registrations", total.registrations);
        emit log_named_uint("accepted deposits", total.deposits);
        emit log_named_uint("accepted approvals", total.approvals);
        emit log_named_uint("accepted withdrawals", total.withdrawals);
        emit log_named_uint("accepted public returns", total.publicReturns);
        emit log_named_uint("refused, real call at the wrong moment", total.refusedReal);
        emit log_named_uint("refused, changed call", total.refusedChanged);
        emit log_named_uint("refused, another sender", total.refusedSender);
        for (uint256 i; i < 15; i++) {
            require(total.accepted[i] != 0, "a real call was never accepted");
        }
        // Well below what the sequences reach now, so that only a real loss of coverage fails.
        require(done > 30, "few sequences");
        require(total.sequences[0] > done / 2, "few deposits");
        require(total.sequences[1] > done / 5, "few withdrawals");
        require(total.sequences[2] > done / 5, "few public returns");
    }
}
