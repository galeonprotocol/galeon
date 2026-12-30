// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-064
pragma solidity 0.8.39;

import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";

// Two releases to rehearse upgrades with, on Base Sepolia or a copy of it. Each is the first release with
// another number and nothing else. A vault that has run them needs a higher number for its next release.

contract RehearsalRelease2 is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {}

    function release() public pure override returns (uint64) {
        return 2;
    }
}

contract RehearsalRelease3 is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {}

    function release() public pure override returns (uint64) {
        return 3;
    }
}
