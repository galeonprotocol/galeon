// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-024
pragma solidity 0.8.39;

/// @notice The calls of USDC that the vault uses.
interface IUsdc {
    function balanceOf(address account) external view returns (uint256);
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
}
