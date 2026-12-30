// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-016
pragma solidity 0.8.39;

// How to call the three generated verifiers in `generated/verifiers.json`. A, B and C are the 512 bytes
// of a proof, as `IGaleonVault` describes them. A verifier answers false for a signal at or above the
// field size, a point outside the curve or its subgroup, and a proof that doesn't match its signals. It
// also answers false when a curve operation runs out of gas, so the caller must check the gas first.

/// @notice Signals: commitment, token, value, context.
interface IDepositVerifier {
    function verifyProof(
        uint256[4] calldata a,
        uint256[8] calldata b,
        uint256[4] calldata c,
        uint256[4] calldata signals
    ) external view returns (bool);
}

/// @notice Signals: nullifier, new commitment, state root, keystore root, approved root, amount out,
/// token out, context.
interface IWithdrawalVerifier {
    function verifyProof(
        uint256[4] calldata a,
        uint256[8] calldata b,
        uint256[4] calldata c,
        uint256[8] calldata signals
    ) external view returns (bool);
}

/// @notice Signals: nullifier, commitment, keystore root, owner, value, token, label.
interface IPublicReturnVerifier {
    function verifyProof(
        uint256[4] calldata a,
        uint256[8] calldata b,
        uint256[4] calldata c,
        uint256[7] calldata signals
    ) external view returns (bool);
}
