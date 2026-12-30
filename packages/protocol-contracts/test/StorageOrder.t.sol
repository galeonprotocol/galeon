// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-050
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {AdminCalls} from "./AdminCalls.sol";

/// @notice Reads every stored variable of the vault from its slot after real calls. It fails if the order of
/// the variables or of the fields of their structs changes.
contract StorageOrderTest is AdminCalls {
    function slot(uint256 number) internal view returns (uint256) {
        return uint256(vm.load(VAULT, bytes32(number)));
    }

    function entry(uint256 key, uint256 number) internal pure returns (uint256) {
        return uint256(keccak256(abi.encode(key, number)));
    }

    function testEverySlot() external {
        // Two deposits, three withdrawals and five notes, so no two counters next to each other are equal.
        vm.roll(block.number + 10);
        runTo(Id.W3);
        // Every setting and admin has a value of its own.
        setCap(700e6);
        setMaxDeposit(30e6);
        setKey(bytes32(uint256(5)));
        nameAdmin(DESTINATION);
        nameUpgradeAdmin(FUNDER);
        V.Summary memory s = vault.summary();

        // stateTree: root, size and 22 left nodes. With five leaves, the first and third are in use.
        eq(slot(0), s.state.root, "state root");
        eq(slot(1), 5, "state size");
        eq(slot(2), stateLeaves[4], "state left 0");
        eq(slot(4), referenceRoot(stateLeaves, 0, 4), "state left 2");
        // keystoreTree, the same.
        eq(slot(24), s.keystore.root, "keystore root");
        eq(slot(25), 2, "keystore size");
        eq(slot(26), keystoreLeaves[0], "keystore left 0");
        eq(slot(27), s.keystore.root, "keystore left 1");

        eq(slot(48), approvedRootOf(), "approvedRoot");
        eq(slot(49), 2, "approvedSize");
        uint256 old = withdrawCall(Id.W1).roots.state;
        eq(slot(entry(old, entry(uint256(V.Tree.State), 50))), timeOf(Id.W1), "replacedAt");
        eq(slot(51), 69.5e6, "totalOwed");
        eq(slot(52), 2, "depositCount");
        eq(slot(53), 3, "spentCount");
        eq(slot(54), uint256(s.spentHash), "spentHash");
        eq(slot(55), uint256(s.deliveredHash), "deliveredHash");

        V.OwnerRecord memory owner = vault.ownerRecord(OWNER_A);
        uint256 keys = entry(uint160(OWNER_A), 56);
        eq(slot(keys), owner.nullifyingKeyHash, "nullifyingKeyHash");
        eq(slot(keys + 1), owner.authDigest, "authDigest");
        eq(slot(keys + 2), uint256(owner.viewingKey), "viewingKey");
        // issued and fromDeposit take one byte each, then comes the value.
        eq(slot(entry(signals(Id.D1)[0], 57)), 100e6 << 16 | 1 << 8 | 1, "commitments");
        eq(slot(entry(signals(Id.W1)[1], 57)), 1, "a note that isn't a deposit");
        eq(slot(entry(signals(Id.W1)[0], 58)), 1, "spent");

        // No entry of a map is in the slot of the map itself. The vault keeps its test records there.
        eq(slot(50), type(uint256).max - 1, "replacedAt itself");
        eq(slot(56), type(uint256).max - 2, "keysOf itself");
        eq(slot(57), type(uint256).max - 3, "commitments itself");
        eq(slot(58), type(uint256).max - 4, "spent itself");

        eq(slot(59), uint256(30e6) << 128 | 700e6, "cap and maxDeposit");
        eq(slot(60), uint160(PUBLISHER), "approvalsPublisher");
        eq(slot(61), 5, "approvalsEncryptionKey");
        eq(slot(62), uint160(SETTINGS_ADMIN), "settingsAdmin");
        eq(slot(63), uint160(DESTINATION), "pendingSettingsAdmin");
        eq(slot(64), born, "deploymentBlock");
        eq(slot(65), 0, "free");
        // ERC-7201 gives this slot for `galeon.vault.upgrade`.
        uint256 upgrades = uint256(keccak256("galeon.vault.upgrade")) - 1;
        upgrades = uint256(keccak256(abi.encode(upgrades))) & ~uint256(0xff);
        eq(slot(upgrades), uint160(UPGRADE_ADMIN), "upgradeAdmin");
        eq(slot(upgrades + 1), uint160(FUNDER), "pendingUpgradeAdmin");
        eq(slot(upgrades + 2), 0, "nothing more");
    }
}
