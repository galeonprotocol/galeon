// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-053
pragma solidity 0.8.39;

import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

import {IGaleonVault as V, IUpgradeableGaleonVault as U} from "../src/IGaleonVault.sol";
import {RealCalls} from "./RealCalls.sol";
import {Vm} from "./TreeBase.sol";

/// @notice Which settings, admins and code the vault should have, worked out from the calls alone. It also
/// writes down the events of each change, and rebuilds everything from the events.
abstract contract SettingsModel is RealCalls {
    struct Settings {
        uint256 cap;
        uint256 maxDeposit;
        address publisher;
        bytes32 key;
        address admin;
        address pendingAdmin;
        address upgradeAdmin;
        address pendingUpgradeAdmin;
        address code;
        uint64 release;
    }

    /// @dev What the vault should have now.
    Settings model;

    /// @dev The block in which the vault's address was created.
    uint256 born;

    /// @dev False in the tests of the vault without upgrades.
    function hasUpgrades() internal pure virtual returns (bool) {
        return true;
    }

    // ---------------------------------------------------------------------------------------------
    // What an accepted change does. Each event is sent from here, in the order the vault must use.
    // ---------------------------------------------------------------------------------------------

    function expectCreation() internal {
        born = block.number;
        if (hasUpgrades()) {
            emit IERC1967.Upgraded(vaultCode);
            expectUpgradeAdmin(UPGRADE_ADMIN);
        }
        expectAdmin(firstSettings.settingsAdmin);
        expectCap(firstSettings.cap);
        expectMaxDeposit(firstSettings.maxDeposit);
        expectPublisher(firstSettings.approvalsPublisher);
        expectKey(firstSettings.approvalsEncryptionKey);
        if (hasUpgrades()) {
            expectRelease(1, vaultCode);
            emit Initializable.Initialized(1);
        }
    }

    function expectCap(uint256 value) internal {
        emit V.CapChanged(model.cap, value);
        model.cap = value;
    }

    function expectMaxDeposit(uint256 value) internal {
        emit V.MaxDepositChanged(model.maxDeposit, value);
        model.maxDeposit = value;
    }

    function expectPublisher(address value) internal {
        emit V.ApprovalsPublisherChanged(model.publisher, value);
        model.publisher = value;
    }

    function expectKey(bytes32 value) internal {
        emit V.ApprovalsEncryptionKeyChanged(model.key, value);
        model.key = value;
    }

    function expectAdminNamed(address value) internal {
        emit V.SettingsAdminNamed(model.admin, value);
        model.pendingAdmin = value;
    }

    function expectAdmin(address value) internal {
        emit V.SettingsAdminChanged(model.admin, value);
        model.admin = value;
        model.pendingAdmin = address(0);
    }

    function expectUpgradeAdminNamed(address value) internal {
        emit U.UpgradeAdminNamed(model.upgradeAdmin, value);
        model.pendingUpgradeAdmin = value;
    }

    function expectUpgradeAdmin(address value) internal {
        emit U.UpgradeAdminChanged(model.upgradeAdmin, value);
        model.upgradeAdmin = value;
        model.pendingUpgradeAdmin = address(0);
    }

    function expectRelease(uint64 number, address code) internal {
        emit U.CodeReleased(model.release, number, code);
        model.release = number;
        model.code = code;
    }

    // ---------------------------------------------------------------------------------------------
    // Comparisons
    // ---------------------------------------------------------------------------------------------

    /// @dev Everything about settings, admins and code that anyone can read.
    function readSettings() internal view returns (Settings memory s) {
        s.cap = vault.cap();
        s.maxDeposit = vault.maxDeposit();
        s.publisher = vault.approvalsPublisher();
        s.key = vault.approvalsEncryptionKey();
        s.admin = vault.settingsAdmin();
        s.pendingAdmin = vault.pendingSettingsAdmin();
        if (!hasUpgrades()) return s;
        U upgradeable = U(VAULT);
        s.upgradeAdmin = upgradeable.upgradeAdmin();
        s.pendingUpgradeAdmin = upgradeable.pendingUpgradeAdmin();
        s.code = upgradeable.implementation();
        s.release = upgradeable.release();
    }

    function sameSettings(Settings memory expected) internal view {
        require(
            keccak256(abi.encode(readSettings())) == keccak256(abi.encode(expected)), "settings"
        );
    }

    /// @dev The settings, and what never changes.
    function compareSettings() internal view {
        sameSettings(model);
        require(
            keccak256(abi.encode(vault.fixedValues())) == keccak256(abi.encode(fixedValues)),
            "fixed values"
        );
        eq(vault.settingsMax(), fixedValues.settingsMax, "maximum");
        eq(vault.deploymentBlock(), born, "deployment block");
    }

    /// @dev Reads one event into `s`. Each one must start from the value that the events before it gave.
    function readSetting(Settings memory s, Vm.Log memory log) internal pure {
        bytes32 topic = log.topics[0];
        if (topic == V.CapChanged.selector) {
            s.cap = nextNumber(log, s.cap);
        } else if (topic == V.MaxDepositChanged.selector) {
            s.maxDeposit = nextNumber(log, s.maxDeposit);
        } else if (topic == V.ApprovalsEncryptionKeyChanged.selector) {
            s.key = bytes32(nextNumber(log, uint256(s.key)));
        } else if (topic == V.ApprovalsPublisherChanged.selector) {
            s.publisher = nextAccount(log, s.publisher);
        } else if (topic == V.SettingsAdminNamed.selector) {
            s.pendingAdmin = nextAccount(log, s.admin);
        } else if (topic == V.SettingsAdminChanged.selector) {
            s.admin = nextAccount(log, s.admin);
            s.pendingAdmin = address(0);
        } else if (topic == U.UpgradeAdminNamed.selector) {
            s.pendingUpgradeAdmin = nextAccount(log, s.upgradeAdmin);
        } else if (topic == U.UpgradeAdminChanged.selector) {
            s.upgradeAdmin = nextAccount(log, s.upgradeAdmin);
            s.pendingUpgradeAdmin = address(0);
        } else if (topic == U.CodeReleased.selector) {
            (uint64 old, uint64 number) = abi.decode(log.data, (uint64, uint64));
            require(old == s.release && number > old, "releases in order");
            s.release = number;
            require(s.code == address(uint160(uint256(log.topics[1]))), "code of the library");
        } else if (topic == IERC1967.Upgraded.selector) {
            s.code = address(uint160(uint256(log.topics[1])));
        } else {
            require(topic == Initializable.Initialized.selector, "unknown event");
        }
    }

    function nextNumber(Vm.Log memory log, uint256 current) private pure returns (uint256) {
        (uint256 old, uint256 value) = abi.decode(log.data, (uint256, uint256));
        eq(old, current, "old value");
        return value;
    }

    function nextAccount(Vm.Log memory log, address current) private pure returns (address) {
        eq(uint256(log.topics[1]), uint160(current), "old account");
        return address(uint160(uint256(log.topics[2])));
    }
}
