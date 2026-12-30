// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-032
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {SettingsModel} from "./SettingsModel.sol";
import {TestUsdc} from "./TestUsdc.sol";
import {Vm} from "./TreeBase.sol";

/// @notice What the vault should hold after each call, worked out from the calls alone. It has its own
/// tree code, and it writes down which events an accepted call sends, in order.
abstract contract VaultModel is SettingsModel {
    uint256 private constant NOTE_LEAF_TAG =
        19400509802338060149895130573397111920411781817193903632279402873440380504273;

    uint256 owed;
    mapping(address account => uint256) money;
    mapping(V.Tree tree => uint256) currentRoot;
    mapping(V.Tree tree => mapping(uint256 root => uint256)) replaced;
    uint256[] stateLeaves;
    uint256[] keystoreLeaves;
    uint256 approvedCount;
    mapping(uint256 commitment => V.CommitmentRecord) issued;
    uint256[] allCommitments;
    mapping(uint256 nullifier => bool) used;
    uint256[] allNullifiers;
    bytes32 spentHash;
    bytes32 deliveredHash;
    mapping(address owner => bool) registered;
    mapping(address owner => V.OwnerRecord) owners;
    address[] allOwners;
    uint256 depositTotal;

    /// @dev Every event of the vault so far, as recorded.
    Vm.Log[] history;

    function setUp() public virtual override {
        vm.recordLogs();
        super.setUp();
        Vm.Log[] memory found = vm.getRecordedLogs();
        for (uint256 i; i < found.length; i++) {
            if (found[i].emitter == VAULT) history.push(found[i]);
        }
        expectCreation();
        sameLogs(history, vm.getRecordedLogs());
        usdc.mint(FUNDER, 20_000e6);
        money[FUNDER] = 20_000e6;
        vm.prank(FUNDER);
        usdc.approve(VAULT, type(uint256).max);
    }

    // ---------------------------------------------------------------------------------------------
    // Calls
    // ---------------------------------------------------------------------------------------------

    /// @dev Sends a call and compares every slot it wrote if it is refused.
    function send(address sender, bytes memory data)
        internal
        returns (bool accepted, bytes memory answer)
    {
        watch();
        vm.recordLogs();
        vm.prank(sender);
        (accepted, answer) = VAULT.call{gas: GAS_LIMIT}(data);
        if (accepted) vm.stopAndReturnStateDiff();
        else nothingChanged();
    }

    /// @dev Sends a real call that must work, then compares events and state with the model.
    function accept(address sender, Id id) internal {
        (bool accepted, bytes memory answer) = send(sender, dataOf(id));
        if (!accepted) {
            assembly ("memory-safe") {
                revert(add(answer, 32), mload(answer))
            }
        }
        follow(id);
    }

    function accept(Id id) internal {
        accept(senderOf(id), id);
    }

    /// @dev After an accepted call.
    function follow(Id id) internal {
        Vm.Log[] memory found = vm.getRecordedLogs();
        expectCall(id);
        finish(found);
    }

    /// @dev After an accepted approvals update with any root.
    function followApprovals(uint256 root, uint256 size) internal {
        Vm.Log[] memory found = vm.getRecordedLogs();
        expectApprovals(root, size);
        finish(found);
    }

    function finish(Vm.Log[] memory found) internal {
        sameLogs(found, vm.getRecordedLogs());
        for (uint256 i; i < found.length; i++) {
            history.push(found[i]);
        }
        compare();
    }

    function refuse(address sender, bytes memory data, bytes memory error_) internal {
        (bool accepted, bytes memory answer) = send(sender, data);
        require(!accepted, "accepted");
        require(keccak256(answer) == keccak256(error_), "another error");
        compare();
    }

    function refuse(Id id, bytes memory error_) internal {
        refuse(senderOf(id), dataOf(id), error_);
    }

    /// @dev Runs the main line up to and including `last`.
    function runTo(Id last) internal {
        for (uint256 i; i <= uint256(last); i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
    }

    /// @dev Whether the vault must accept a real call now. Written from the rules, not from the vault.
    function works(Id id) internal view returns (bool) {
        if (id == Id.AP1) return model.publisher == PUBLISHER;
        if (isReturn(id)) {
            ReturnCall memory c = returnCall(id);
            return !used[c.nullifier] && issued[c.terms.commitment].issued
                && isKnown(V.Tree.Keystore, c.terms.keystoreRoot)
                && (c.signature.length == 0 || block.timestamp < DEADLINE);
        }
        if (block.timestamp >= DEADLINE) return false;
        if (isRegister(id)) return !registered[registerCall(id).message.owner];
        if (isDeposit(id)) {
            V.DepositTerms memory terms = depositCall(id).terms;
            // The cap may be below what is owed already.
            return !issued[terms.commitment].issued && terms.value <= model.maxDeposit
                && owed + terms.value <= model.cap;
        }
        WithdrawCall memory w = withdrawCall(id);
        uint256 root = w.roots.state;
        bool fresh = root == currentRoot[V.Tree.State]
            || block.timestamp < replaced[V.Tree.State][root] + 30 minutes;
        return !used[w.nullifier] && !issued[w.commitment].issued && fresh
            && isKnown(V.Tree.State, root) && isKnown(V.Tree.Keystore, w.roots.keystore)
            && w.roots.approved == currentRoot[V.Tree.Approved];
    }

    function isKnown(V.Tree tree, uint256 root) internal view returns (bool) {
        return root != 0 && (root == currentRoot[tree] || replaced[tree][root] != 0);
    }

    // ---------------------------------------------------------------------------------------------
    // What an accepted call does. Each event is sent from here, in the order the vault must use.
    // ---------------------------------------------------------------------------------------------

    function expectCall(Id id) private {
        if (isRegister(id)) expectRegister(registerCall(id).message);
        else if (isDeposit(id)) expectDeposit(depositCall(id));
        else if (isReturn(id)) expectReturn(returnCall(id));
        else if (id == Id.AP1) expectApprovals(approvedRootOf(), 2);
        else expectWithdraw(withdrawCall(id));
    }

    function expectRegister(Bindings.Registration memory m) private {
        registered[m.owner] = true;
        owners[m.owner] = V.OwnerRecord(true, m.nullifyingKeyHash, m.authDigest, m.viewingKey, 1);
        allOwners.push(m.owner);
        uint256 index = keystoreLeaves.length;
        keystoreLeaves.push(
            hash3.poseidon([uint256(uint160(m.owner)), m.nullifyingKeyHash, m.authDigest])
        );
        expectRoot(V.Tree.Keystore, referenceRoot(keystoreLeaves, 0, index + 1), index + 1);
        emit V.KeysRegistered(
            index, m.owner, m.nullifyingKeyHash, m.authDigest, m.viewingKey, index
        );
    }

    function expectDeposit(DepositCall memory c) private {
        owed += c.terms.value;
        depositTotal++;
        expectNote(c.terms.commitment, c.note, true, c.terms.value);
        emit V.Deposit(
            c.terms.commitment,
            c.terms.funder,
            c.terms.value,
            c.terms.fee,
            c.terms.feeRecipient,
            c.record
        );
        expectMoney(c.terms.funder, VAULT, c.terms.value + c.terms.fee);
        expectMoney(VAULT, c.terms.feeRecipient, c.terms.fee);
    }

    function expectApprovals(uint256 root, uint256 size) private {
        approvedCount = size;
        expectRoot(V.Tree.Approved, root, size);
    }

    function expectWithdraw(WithdrawCall memory c) private {
        owed -= c.terms.amountOut;
        expectSpent(c.nullifier, V.Operation.Withdrawal);
        expectNote(c.commitment, c.envelopes[0], false, 0);
        uint256[] memory nullifiers = new uint256[](1);
        nullifiers[0] = c.nullifier;
        emit V.Withdrawal(
            nullifiers,
            c.terms.destination,
            c.terms.amountOut,
            c.terms.fee,
            c.terms.feeRecipient,
            address(0),
            0
        );
        expectMoney(VAULT, c.terms.destination, c.terms.amountOut - c.terms.fee);
        expectMoney(VAULT, c.terms.feeRecipient, c.terms.fee);
    }

    function expectReturn(ReturnCall memory c) private {
        owed -= c.terms.value;
        expectSpent(c.nullifier, V.Operation.PublicReturn);
        emit V.PublicReturn(
            c.terms.commitment,
            c.nullifier,
            c.terms.owner,
            c.terms.value,
            c.terms.label,
            c.terms.fee,
            c.terms.feeRecipient
        );
        expectMoney(VAULT, c.terms.owner, c.terms.value - c.terms.fee);
        expectMoney(VAULT, c.terms.feeRecipient, c.terms.fee);
    }

    function expectRoot(V.Tree tree, uint256 root, uint256 size) private {
        uint256 old = currentRoot[tree];
        if (old != 0) replaced[tree][old] = block.timestamp;
        currentRoot[tree] = root;
        emit V.RootPublished(tree, root, size, block.timestamp);
    }

    function expectNote(uint256 commitment, bytes memory envelope, bool fromDeposit, uint256 value)
        private
    {
        uint256 index = stateLeaves.length;
        stateLeaves.push(hash3.poseidon([NOTE_LEAF_TAG, commitment, block.timestamp]));
        expectRoot(V.Tree.State, referenceRoot(stateLeaves, 0, index + 1), index + 1);
        deliveredHash =
            Bindings.nextDelivered(deliveredHash, index, commitment, keccak256(envelope));
        issued[commitment] = V.CommitmentRecord(true, fromDeposit, value);
        allCommitments.push(commitment);
        emit V.NoteAdded(index, commitment, block.timestamp, envelope);
    }

    function expectSpent(uint256 nullifier, V.Operation operation) private {
        emit V.NullifierSpent(nullifier, allNullifiers.length, operation);
        spentHash = Bindings.nextSpent(spentHash, nullifier);
        used[nullifier] = true;
        allNullifiers.push(nullifier);
    }

    function expectMoney(address from, address to, uint256 amount) private {
        if (amount == 0) return;
        money[from] -= amount;
        money[to] += amount;
        emit TestUsdc.Transfer(from, to, amount);
    }

    // ---------------------------------------------------------------------------------------------
    // Comparisons
    // ---------------------------------------------------------------------------------------------

    /// @dev The same events with the same values in the same order, each from the right contract.
    function sameLogs(Vm.Log[] memory found, Vm.Log[] memory expected) private pure {
        eq(found.length, expected.length, "number of events");
        for (uint256 i; i < found.length; i++) {
            bool isUsdc = expected[i].topics[0] == TestUsdc.Transfer.selector;
            require(found[i].emitter == (isUsdc ? USDC : VAULT), "emitter");
            require(
                keccak256(abi.encode(found[i].topics, found[i].data))
                    == keccak256(abi.encode(expected[i].topics, expected[i].data)),
                "event"
            );
        }
    }

    /// @dev The whole state of the vault, and every balance.
    function compare() internal view {
        V.Summary memory s = vault.summary();
        eq(s.state.root, currentRoot[V.Tree.State], "state root");
        eq(s.state.size, stateLeaves.length, "state size");
        eq(s.keystore.root, currentRoot[V.Tree.Keystore], "keystore root");
        eq(s.keystore.size, keystoreLeaves.length, "keystore size");
        eq(s.approved.root, currentRoot[V.Tree.Approved], "approved root");
        eq(s.approved.size, approvedCount, "approved size");
        eq(s.spentCount, allNullifiers.length, "spent count");
        require(s.spentHash == spentHash && s.deliveredHash == deliveredHash, "running hash");
        eq(vault.totalOwed(), owed, "total owed");
        compareSettings();
        compareHidden();

        address[9] memory accounts = [
            DEPLOYER,
            PUBLISHER,
            OWNER_A,
            OWNER_B,
            FUNDER,
            DESTINATION,
            FEE_RECIPIENT,
            STRANGER,
            VAULT
        ];
        for (uint256 i; i < 9; i++) {
            eq(usdc.balanceOf(accounts[i]), money[accounts[i]], "balance");
        }
        for (uint256 i; i < allCommitments.length; i++) {
            uint256 commitment = allCommitments[i];
            require(
                keccak256(abi.encode(vault.commitmentRecord(commitment)))
                    == keccak256(abi.encode(issued[commitment])),
                "commitment"
            );
        }
        for (uint256 i; i < allNullifiers.length; i++) {
            require(vault.isSpent(allNullifiers[i]), "nullifier");
        }
        for (uint256 i; i < allOwners.length; i++) {
            require(
                keccak256(abi.encode(vault.ownerRecord(allOwners[i])))
                    == keccak256(abi.encode(owners[allOwners[i]])),
                "owner"
            );
        }
        // The cap can go below what is owed, but the maximum of the cap never changes.
        require(money[VAULT] >= owed && owed <= CAP, "owes too much");
    }

    /// @dev The slots of the four maps, and what the vault with upgrades writes there. The other vault leaves
    /// them empty.
    function mapRecord(uint256 map) internal pure returns (uint256 slot, uint256 value) {
        slot = [uint256(50), 56, 57, 58][map];
        value = hasUpgrades() ? type(uint256).max - 1 - map : 0;
    }

    /// @dev What no public read of the app shows, read from storage: the number of deposits, and the test
    /// record of each map.
    function compareHidden() private view {
        eq(uint256(vm.load(VAULT, bytes32(uint256(52)))), depositTotal, "deposit count");
        for (uint256 i; i < 4; i++) {
            (uint256 slot, uint256 value) = mapRecord(i);
            eq(uint256(vm.load(VAULT, bytes32(slot))), value, "test record");
        }
    }

    /// @dev What the recorded events give on their own, without the model.
    struct Rebuilt {
        uint256[] state;
        uint256[] keystore;
        uint256 stateSize;
        uint256 keystoreSize;
        uint256[3] roots;
        uint256[3] sizes;
        bytes32 spentHash;
        bytes32 deliveredHash;
        uint256 spentCount;
        uint256 owed;
        Settings settings;
    }

    function rebuild() internal view {
        Rebuilt memory r;
        r.state = new uint256[](history.length);
        r.keystore = new uint256[](history.length);
        for (uint256 i; i < history.length; i++) {
            if (history[i].emitter == VAULT) readEvent(r, history[i]);
        }
        V.Summary memory s = vault.summary();
        eq(s.state.root, r.roots[0], "rebuilt state root");
        eq(s.state.size, r.stateSize, "rebuilt state size");
        eq(s.keystore.root, r.roots[1], "rebuilt keystore root");
        eq(s.keystore.size, r.keystoreSize, "rebuilt keystore size");
        eq(s.spentCount, r.spentCount, "rebuilt spent count");
        require(s.spentHash == r.spentHash, "rebuilt spent hash");
        require(s.deliveredHash == r.deliveredHash, "rebuilt delivered hash");
        eq(vault.totalOwed(), r.owed, "rebuilt total owed");
        sameSettings(r.settings);
    }

    function readEvent(Rebuilt memory r, Vm.Log memory log) private view {
        bytes32 topic = log.topics[0];
        if (topic == V.RootPublished.selector) {
            uint256 tree = uint256(log.topics[1]);
            (r.roots[tree], r.sizes[tree],) = abi.decode(log.data, (uint256, uint256, uint256));
        } else if (topic == V.NoteAdded.selector) {
            (uint256 time, bytes memory envelope) = abi.decode(log.data, (uint256, bytes));
            uint256 commitment = uint256(log.topics[2]);
            eq(uint256(log.topics[1]), r.stateSize, "leaf index");
            r.state[r.stateSize++] = hash3.poseidon([NOTE_LEAF_TAG, commitment, time]);
            eq(r.roots[0], referenceRoot(r.state, 0, r.stateSize), "published state root");
            eq(r.sizes[0], r.stateSize, "published state size");
            r.deliveredHash = Bindings.nextDelivered(
                r.deliveredHash, r.stateSize - 1, commitment, keccak256(envelope)
            );
        } else if (topic == V.KeysRegistered.selector) {
            (uint256 hash, uint256 digest,, uint256 position) =
                abi.decode(log.data, (uint256, uint256, bytes32, uint256));
            eq(position, r.keystoreSize, "position");
            r.keystore[r.keystoreSize++] = hash3.poseidon([uint256(log.topics[2]), hash, digest]);
            eq(r.roots[1], referenceRoot(r.keystore, 0, r.keystoreSize), "published keystore root");
            eq(r.sizes[1], r.keystoreSize, "published keystore size");
        } else if (topic == V.NullifierSpent.selector) {
            (uint256 position,) = abi.decode(log.data, (uint256, uint8));
            eq(position, r.spentCount++, "position");
            r.spentHash = Bindings.nextSpent(r.spentHash, uint256(log.topics[1]));
        } else if (topic == V.Deposit.selector) {
            (uint256 value,,,) = abi.decode(log.data, (uint256, uint256, address, bytes));
            r.owed += value;
        } else if (topic == V.Withdrawal.selector) {
            (, uint256 amount,,,,) =
                abi.decode(log.data, (uint256[], uint256, uint256, address, address, bytes32));
            r.owed -= amount;
        } else if (topic == V.PublicReturn.selector) {
            (uint256 value,,,) = abi.decode(log.data, (uint256, uint256, uint256, address));
            r.owed -= value;
        } else {
            readSetting(r.settings, log);
        }
    }
}
