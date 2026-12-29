// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-058
pragma solidity 0.8.39;

import {FixedGaleonVault} from "../src/FixedGaleonVault.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V, IUpgradeableGaleonVault as U} from "../src/IGaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {AdminCalls} from "./AdminCalls.sol";
import {SecondRelease} from "./LaterReleases.sol";
import {MainLineTest} from "./MainLine.t.sol";

/// @notice Every test of the main line, with the vault that can't be upgraded. It is at the same address, so
/// the same real proofs fit.
contract MainLineWithoutUpgradesTest is MainLineTest {
    function hasUpgrades() internal pure override returns (bool) {
        return false;
    }

    function newVault() internal override returns (GaleonVault) {
        vm.prank(DEPLOYER);
        return new FixedGaleonVault(fixedValues, firstSettings);
    }
}

/// @notice Its settings change like those of the other vault, and nothing changes its code.
contract VaultWithoutUpgradesTest is AdminCalls {
    function hasUpgrades() internal pure override returns (bool) {
        return false;
    }

    function newVault() internal override returns (GaleonVault) {
        vm.prank(DEPLOYER);
        return new FixedGaleonVault(fixedValues, firstSettings);
    }

    function testSettingsChange() external {
        runTo(Id.AP1);
        setCap(1);
        setMaxDeposit(20e6);
        setKey(bytes32(uint256(5)));
        nameAdmin(DESTINATION);
        acceptAdmin();
        setPublisher(STRANGER);
        refuse(
            DESTINATION,
            abi.encodeCall(GaleonVault.setApprovalsPublisher, (DESTINATION)),
            abi.encodeWithSelector(GaleonVault.PublisherIsAdmin.selector, DESTINATION)
        );
        refuse(
            SETTINGS_ADMIN,
            abi.encodeCall(GaleonVault.setCap, (5)),
            abi.encodeWithSelector(GaleonVault.CallerNotSettingsAdmin.selector, SETTINGS_ADMIN)
        );
        for (uint256 i = uint256(Id.W1); i < LINE; i++) {
            vm.warp(timeOf(Id(i)));
            if (Id(i) == Id.D3) {
                refuse(Id.D3, abi.encodeWithSelector(V.CapExceeded.selector, 20e6, 0));
                setCap(CAP);
            }
            accept(Id(i));
        }
        rebuild();
    }

    function testHasNoUpgradeFunctions() external {
        runTo(Id.R1);
        address next = address(new SecondRelease(fixedValues));
        bytes[11] memory calls = [
            upgradeCall(next, ""),
            startCall(),
            abi.encodeCall(UpgradeableGaleonVault.nameUpgradeAdmin, (UPGRADE_ADMIN)),
            abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ()),
            abi.encodeCall(UpgradeableGaleonVault.giveUpUpgrades, ()),
            abi.encodeWithSignature("proxiableUUID()"),
            abi.encodeCall(U.release, ()),
            abi.encodeCall(U.implementation, ()),
            abi.encodeCall(U.upgradeAdmin, ()),
            abi.encodeCall(U.pendingUpgradeAdmin, ()),
            abi.encodeCall(UpgradeableGaleonVault.hiddenValues, ())
        ];
        address[4] memory senders = [address(0), UPGRADE_ADMIN, SETTINGS_ADMIN, DEPLOYER];
        for (uint256 i; i < calls.length; i++) {
            for (uint256 j; j < 4; j++) {
                refuse(senders[j], calls[i], "");
            }
        }
    }
}
