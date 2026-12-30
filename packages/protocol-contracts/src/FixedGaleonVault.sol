// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-052
pragma solidity 0.8.39;

import {GaleonVault} from "./GaleonVault.sol";

/// @title First Galeon test vault, without upgrades
/// @notice Test assets only. The same vault as `UpgradeableGaleonVault`, deployed directly. Its settings can
/// change, and nobody can ever change its code.
contract FixedGaleonVault is GaleonVault {
    constructor(Fixed memory values, Start memory first) GaleonVault(values) {
        _start(first);
    }
}
