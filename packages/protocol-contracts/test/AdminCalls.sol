// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-054
pragma solidity 0.8.39;

import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";

import {GaleonVault} from "../src/GaleonVault.sol";
import {IUpgradeableGaleonVault as U} from "../src/IGaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {Vm} from "./TreeBase.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice Changes of settings, admins and code, each compared with the model like every other call.
abstract contract AdminCalls is VaultModel {
    /// @dev Sends a call that must work, and gives its events.
    function mustWork(address sender, bytes memory data) internal returns (Vm.Log[] memory) {
        (bool accepted, bytes memory answer) = send(sender, data);
        if (!accepted) {
            assembly ("memory-safe") {
                revert(add(answer, 32), mload(answer))
            }
        }
        return vm.getRecordedLogs();
    }

    function setCap(uint256 value) internal {
        Vm.Log[] memory found = mustWork(model.admin, abi.encodeCall(GaleonVault.setCap, (value)));
        expectCap(value);
        finish(found);
    }

    function setMaxDeposit(uint256 value) internal {
        Vm.Log[] memory found =
            mustWork(model.admin, abi.encodeCall(GaleonVault.setMaxDeposit, (value)));
        expectMaxDeposit(value);
        finish(found);
    }

    function setPublisher(address value) internal {
        Vm.Log[] memory found =
            mustWork(model.admin, abi.encodeCall(GaleonVault.setApprovalsPublisher, (value)));
        expectPublisher(value);
        finish(found);
    }

    function setKey(bytes32 value) internal {
        Vm.Log[] memory found =
            mustWork(model.admin, abi.encodeCall(GaleonVault.setApprovalsEncryptionKey, (value)));
        expectKey(value);
        finish(found);
    }

    function nameAdmin(address value) internal {
        Vm.Log[] memory found =
            mustWork(model.admin, abi.encodeCall(GaleonVault.nameSettingsAdmin, (value)));
        expectAdminNamed(value);
        finish(found);
    }

    function acceptAdmin() internal {
        address next = model.pendingAdmin;
        Vm.Log[] memory found = mustWork(next, abi.encodeCall(GaleonVault.acceptSettingsAdmin, ()));
        expectAdmin(next);
        finish(found);
    }

    function nameUpgradeAdmin(address value) internal {
        Vm.Log[] memory found = mustWork(
            model.upgradeAdmin, abi.encodeCall(UpgradeableGaleonVault.nameUpgradeAdmin, (value))
        );
        expectUpgradeAdminNamed(value);
        finish(found);
    }

    function acceptUpgradeAdmin() internal {
        address next = model.pendingUpgradeAdmin;
        Vm.Log[] memory found =
            mustWork(next, abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ()));
        expectUpgradeAdmin(next);
        finish(found);
    }

    function giveUpUpgrades() internal {
        Vm.Log[] memory found =
            mustWork(model.upgradeAdmin, abi.encodeCall(UpgradeableGaleonVault.giveUpUpgrades, ()));
        expectUpgradeAdmin(address(0));
        finish(found);
    }

    function upgradeCall(address next, bytes memory data) internal pure returns (bytes memory) {
        return abi.encodeCall(UpgradeableGaleonVault.upgradeToAndCall, (next, data));
    }

    /// @param data A call to the new code that sends no event, or nothing.
    function upgrade(address next, bytes memory data) internal {
        Vm.Log[] memory found = mustWork(model.upgradeAdmin, upgradeCall(next, data));
        emit IERC1967.Upgraded(next);
        expectRelease(U(next).release(), next);
        finish(found);
    }

    /// @param data A call to the new code that starts something for the first time, as start number `start`.
    /// The library sends an event for it.
    function upgradeAndStart(address next, bytes memory data, uint64 start) internal {
        Vm.Log[] memory found = mustWork(model.upgradeAdmin, upgradeCall(next, data));
        emit IERC1967.Upgraded(next);
        emit Initializable.Initialized(start);
        expectRelease(U(next).release(), next);
        finish(found);
    }

    function refuseUpgrade(address next, bytes memory data, bytes memory error_) internal {
        refuse(model.upgradeAdmin, upgradeCall(next, data), error_);
    }
}
