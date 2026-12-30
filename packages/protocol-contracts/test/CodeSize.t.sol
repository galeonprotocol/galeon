// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-059
pragma solidity 0.8.39;

import {FixedGaleonVault} from "../src/FixedGaleonVault.sol";
import {VaultBase} from "./VaultBase.sol";

/// @notice Ethereum accepts no contract above 24,576 bytes. Both vaults stay at or below it in every build,
/// also without the Yul optimizer, which gives the larger code and is only for tests.
contract CodeSizeTest is VaultBase {
    event log_named_uint(string key, uint256 val);

    function sizes() internal returns (uint256 upgradeable, uint256 withoutUpgrades) {
        upgradeable = vaultCode.code.length;
        withoutUpgrades = address(new FixedGaleonVault(fixedValues, firstSettings)).code.length;
        emit log_named_uint("with upgrades", upgradeable);
        emit log_named_uint("without upgrades", withoutUpgrades);
    }

    function testHardLimit() external {
        (uint256 upgradeable, uint256 withoutUpgrades) = sizes();
        require(upgradeable <= 24_576 && withoutUpgrades <= 24_576, "too large");
        require(withoutUpgrades < upgradeable, "the upgrades are missing");
    }
}

/// @notice The normal build is the one that gets deployed, and it stays at or below 24,000 bytes.
/// `pnpm test:no-yul` leaves this contract out.
contract DeployedCodeSizeTest is CodeSizeTest {
    function testOwnLimit() external {
        (uint256 upgradeable, uint256 withoutUpgrades) = sizes();
        require(upgradeable <= 24_000 && withoutUpgrades <= 24_000, "too large");
    }
}
