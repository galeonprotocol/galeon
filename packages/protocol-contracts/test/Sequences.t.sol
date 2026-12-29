// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-036
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {AdminCalls} from "./AdminCalls.sol";
import {ChangingRelease, FourthRelease, SecondRelease, ThirdRelease} from "./LaterReleases.sol";

/// @notice Random sequences of the real calls in any order, mixed with changed calls, other senders,
/// approvals, gifts of USDC, time jumps, and changes of settings, admins and code. `works` in the model says beforehand if each real call must
/// be accepted. After every step, accepted or refused, the whole state is compared, which covers these
/// rules: the vault holds what it owes, nothing is spent or issued twice, the total owed is exact, a
/// refused call changes nothing, no key moves funds, and the events rebuild every root, running hash,
/// setting and admin.
contract SequencesTest is AdminCalls {
    uint256 constant STEPS = 30;
    uint256 constant SEQUENCES = 256;
    uint256 constant ADMIN_CALLS = 10;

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
        uint256 lowCap; // deposits refused with a cap below what is owed
        uint256 refusedAdmin; // wrong caller, value or code
        uint256[ADMIN_CALLS] admin; // accepted, by kind
        uint256[15] accepted; // by call
        uint256[3] sequences; // how many had a deposit, a withdrawal, a return
    }

    event log_named_uint(string key, uint256 val);

    uint256 private seed;
    uint256 private next; // of the main line
    Counts private counts;
    uint256 private added; // the variable of the second release
    address[3] private releases;
    address private changing;

    function setUp() public override {
        super.setUp();
        releases[0] = address(new SecondRelease(fixedValues));
        releases[1] = address(new ThirdRelease(fixedValues));
        releases[2] = address(new FourthRelease(fixedValues));
        changing = address(new ChangingRelease(fixedValues));
    }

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
        if (pick(4) == 0) {
            admin(pick(ADMIN_CALLS + 4));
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
            if (isDeposit(id) && owed > model.cap) counts.lowCap++;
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
            // Any of them may be the publisher by now.
            if (id == Id.AP1 && sender == model.publisher) return;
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
        address sender = model.publisher == address(0) ? PUBLISHER : model.publisher;
        (bool accepted,) = send(sender, abi.encodeCall(V.publishApprovals, (root, size)));
        require(accepted == (model.publisher != address(0)), "approvals");
        if (!accepted) {
            compare();
            return;
        }
        followApprovals(root, size);
        counts.approvals++;
    }

    /// @dev Half of the time the whole range is open again, or deposits would soon stop for good.
    function newAmount() private returns (uint256) {
        uint256 which = pick(6);
        if (which == 0) return 0;
        if (which == 1) return owed / 2;
        if (which == 2) return pick(200e6);
        return CAP;
    }

    function account() private returns (address) {
        address[7] memory accounts =
            [SETTINGS_ADMIN, UPGRADE_ADMIN, PUBLISHER, PUBLISHER, DEPLOYER, STRANGER, address(0)];
        return accounts[pick(7)];
    }

    /// @dev One change by whoever may make it, or one that must be refused.
    function admin(uint256 kind) private {
        if (kind == 0) setCap(newAmount());
        else if (kind == 1) setMaxDeposit(newAmount());
        else if (kind == 2 && !newPublisher(account())) return;
        else if (kind == 3) setKey(keccak256(abi.encode(pick(1000))));
        else if (kind == 4) nameAdmin(account());
        else if (kind == 5 && !acceptRole()) return;
        else if (kind >= 6 && kind < 10 && !upgradeRole(kind)) return;
        else if (kind >= 10) refusedAdmin();
        if (kind < 10) counts.admin[kind]++;
        if (model.release > 1) eq(SecondRelease(VAULT).added(), added, "added");
    }

    function isAdmin(address who) private view returns (bool) {
        return who != address(0) && (who == model.admin || who == model.upgradeAdmin);
    }

    function samePublisher(address who) private pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.PublisherIsAdmin.selector, who);
    }

    function newPublisher(address who) private returns (bool) {
        if (!isAdmin(who)) {
            setPublisher(who);
            return true;
        }
        bytes memory data = abi.encodeCall(GaleonVault.setApprovalsPublisher, (who));
        refuse(model.admin, data, samePublisher(who));
        counts.refusedAdmin++;
        return false;
    }

    function acceptRole() private returns (bool) {
        if (model.pendingAdmin == address(0)) nameAdmin(account());
        address who = model.pendingAdmin;
        if (who == address(0)) return false;
        if (who != model.publisher) {
            acceptAdmin();
            return true;
        }
        refuse(who, abi.encodeCall(GaleonVault.acceptSettingsAdmin, ()), samePublisher(who));
        counts.refusedAdmin++;
        return false;
    }

    function upgradeRole(uint256 kind) private returns (bool) {
        if (model.upgradeAdmin == address(0)) return false;
        if (kind == 6) {
            nameUpgradeAdmin(account());
            return true;
        }
        if (kind == 7) {
            if (model.pendingUpgradeAdmin == address(0)) nameUpgradeAdmin(account());
            address who = model.pendingUpgradeAdmin;
            if (who == address(0)) return false;
            if (who != model.publisher) {
                acceptUpgradeAdmin();
                return true;
            }
            bytes memory data = abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ());
            refuse(who, data, samePublisher(who));
            counts.refusedAdmin++;
            return false;
        }
        if (kind == 8) {
            if (model.release == 4) return false;
            uint256 value = pick(1000);
            bool withCall = pick(2) == 0;
            if (withCall) added = value;
            upgrade(
                releases[model.release - 1],
                withCall ? abi.encodeCall(SecondRelease.setAdded, (value)) : bytes("")
            );
            return true;
        }
        if (pick(4) != 0) return false;
        giveUpUpgrades();
        return true;
    }

    /// @dev Another caller, a value above the maximum, an old release, or code that changes the state.
    function refusedAdmin() private {
        bytes[8] memory calls = [
            abi.encodeCall(GaleonVault.setCap, (newAmount())),
            abi.encodeCall(GaleonVault.setMaxDeposit, (newAmount())),
            abi.encodeCall(GaleonVault.setApprovalsPublisher, (DESTINATION)),
            abi.encodeCall(GaleonVault.setApprovalsEncryptionKey, (CONFIG_ID)),
            abi.encodeCall(GaleonVault.nameSettingsAdmin, (DESTINATION)),
            abi.encodeCall(UpgradeableGaleonVault.nameUpgradeAdmin, (DESTINATION)),
            abi.encodeCall(UpgradeableGaleonVault.giveUpUpgrades, ()),
            upgradeCall(releases[pick(3)], "")
        ];
        uint256 which = pick(11);
        address sender = model.admin;
        bytes memory data;
        if (which < 8) {
            data = calls[which];
            sender = account();
            if (sender == address(0)) return;
            if (sender == (which < 5 ? model.admin : model.upgradeAdmin)) return;
        } else if (which == 8) {
            data = abi.encodeCall(GaleonVault.setCap, (CAP + 1 + pick(CAP)));
        } else {
            sender = model.upgradeAdmin == address(0) ? UPGRADE_ADMIN : model.upgradeAdmin;
            data = which == 9
                ? upgradeCall(vaultCode, "")
                : upgradeCall(changing, abi.encodeCall(ChangingRelease.change, (1 + pick(17))));
        }
        // A change that would go below zero already fails in the new code.
        (bool accepted,) = send(sender, data);
        require(!accepted, "accepted a change that must be refused");
        counts.refusedAdmin++;
        compare();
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
            total.lowCap += one.lowCap;
            total.refusedAdmin += one.refusedAdmin;
            for (uint256 j; j < ADMIN_CALLS; j++) {
                total.admin[j] += one.admin[j];
            }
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
        emit log_named_uint("refused, cap below what is owed", total.lowCap);
        emit log_named_uint("refused, setting, admin or upgrade", total.refusedAdmin);
        for (uint256 i; i < ADMIN_CALLS; i++) {
            emit log_named_uint("accepted, setting, admin or upgrade", total.admin[i]);
            // The last kinds need several others before them.
            require(total.admin[i] != 0, "a change was never accepted");
        }
        require(total.lowCap != 0, "never a low cap");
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
