// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-059
pragma solidity 0.8.39;

import {FixedGaleonVault} from "../src/FixedGaleonVault.sol";
import {VaultBase} from "./VaultBase.sol";

/// @notice Ethereum accepts no contract above 24,576 bytes. The vaults stay at or below 24,000, also in the
/// build without the Yul optimizer, which is the larger one.
contract CodeSizeTest is VaultBase {
    uint256 constant LARGEST = 24_000;

    event log_named_uint(string key, uint256 val);

    function testCodeSize() external {
        uint256 upgradeable = vaultCode.code.length;
        uint256 withoutUpgrades =
            address(new FixedGaleonVault(fixedValues, firstSettings)).code.length;
        emit log_named_uint("with upgrades", upgradeable);
        emit log_named_uint("without upgrades", withoutUpgrades);
        require(upgradeable <= LARGEST && withoutUpgrades <= LARGEST, "too large");
        require(withoutUpgrades < upgradeable, "the upgrades are missing");
    }
}
