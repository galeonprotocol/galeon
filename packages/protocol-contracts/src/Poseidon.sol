// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-006
pragma solidity 0.8.39;

import {IGaleonVault as V} from "./IGaleonVault.sol";

/// @dev Size of the BLS12-381 scalar field, `r`.
uint256 constant FIELD_SIZE =
    52435875175126190479447740508185965837690552500527637822603658699938581184513;

/// @notice The generated hash of two inputs, `poseidon2` in `generated/poseidon.json`.
/// @dev It reduces its inputs: `x` and `x + r` give the same hash. Call `requireField` first on
/// every value that comes from a caller.
interface IPoseidon2 {
    function poseidon(uint256[2] calldata inputs) external pure returns (uint256);
}

/// @notice The generated hash of three inputs, `poseidon3`. It reduces its inputs too.
interface IPoseidon3 {
    function poseidon(uint256[3] calldata inputs) external pure returns (uint256);
}

/// @dev Refuses a value at or above the field size. Nothing is ever reduced.
function requireField(uint256 value) pure {
    if (value >= FIELD_SIZE) revert V.NotBelowFieldSize(value);
}
