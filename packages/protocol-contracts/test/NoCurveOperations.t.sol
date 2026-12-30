// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-040
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {VaultModel} from "./VaultModel.sol";

interface VmVersion {
    function setEvmVersion(string calldata version) external;
    function getEvmVersion() external view returns (string memory);
}

/// @notice A chain without the BLS12-381 operations, such as one at Cancun. The real verifiers answer
/// false there, so no money gets in, and none that is already inside leaves.
contract NoCurveOperationsTest is VaultModel {
    VmVersion constant versions = VmVersion(address(vm));

    /// @dev Adds two points at infinity: 128 zero bytes where the operation exists, nothing where not.
    function hasOperations() internal view returns (bool) {
        (bool success, bytes memory answer) = address(0x0b).staticcall(new bytes(256));
        return success && answer.length == 128;
    }

    function useCancun() internal {
        versions.setEvmVersion("cancun");
        require(!hasOperations(), "it has them");
    }

    function usePrague() internal {
        versions.setEvmVersion("prague");
        require(hasOperations(), "it lacks them");
    }

    function invalidProof() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(V.InvalidProof.selector);
    }

    /// @dev The constructor can't notice it, because false is what it expects from a verifier.
    function testAVaultDeployedThereTakesNoMoney() external {
        useCancun();
        address other = address(newHarness());
        require(other.code.length != 0, "not deployed");

        // The vault of the real proofs, still without any call.
        vm.warp(timeOf(Id.R1));
        accept(Id.R1);
        vm.warp(timeOf(Id.D1));
        refuse(Id.D1, invalidProof());
        eq(usdc.balanceOf(VAULT), 0, "money got in");
        usePrague();
        accept(Id.D1);
    }

    function testNothingLeavesWithoutThem() external {
        runTo(Id.AP1);
        vm.warp(timeOf(Id.W1));
        accept(Id.D3);
        useCancun();
        Id[5] memory calls = [Id.W1, Id.W4, Id.W5, Id.P2, Id.P3];
        for (uint256 i; i < calls.length; i++) {
            refuse(calls[i], invalidProof());
        }
        usePrague();
        accept(Id.W1);
        accept(Id.W4);
        accept(Id.P2);
        rebuild();
    }
}
