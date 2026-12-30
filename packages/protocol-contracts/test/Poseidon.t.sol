// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-010
pragma solidity 0.8.39;

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {TreeBase} from "./TreeBase.sol";

/// @notice The generated hash contracts against the wallet library's values.
contract PoseidonTest is TreeBase {
    function testPinnedCode() external view {
        require(
            sha256(creationCode(".poseidon2.creationCode"))
                == 0xd4ad47da638cbe29a9ae43f670eb6d50ea4df96254cb40540f89a7b1686682f4,
            "poseidon2"
        );
        require(
            sha256(creationCode(".poseidon3.creationCode"))
                == 0x61f1b689776f95a1dfb3042bd228f53b5a6ae3941b5e87535379d49717669f72,
            "poseidon3"
        );
    }

    /// @dev The first 100 values have two inputs, the other 100 have three.
    function testAll200Values() external view {
        string memory file = "test/vectors/poseidon.json";
        for (uint256 i; i < 200; i++) {
            string memory item = string.concat("$[", vm.toString(i), "]");
            uint256[] memory x = this.readNumbers(file, string.concat(item, ".inputs"));
            uint256 expected = this.readNumber(file, string.concat(item, ".hash"));
            eq(x.length, i < 100 ? 2 : 3, "number of inputs");
            uint256 found =
                i < 100 ? hash2.poseidon([x[0], x[1]]) : hash3.poseidon([x[0], x[1], x[2]]);
            eq(found, expected, "hash");
        }
    }

    /// @dev Why the caller has to refuse values at or above `r`.
    function testFuzzHashReducesItsInputs(uint256 a, uint256 b, uint256 c) external view {
        (a, b, c) = (field(a), field(b), field(c));
        uint256 two = hash2.poseidon([a, b]);
        eq(hash2.poseidon([a + FIELD_SIZE, b]), two, "first of two");
        eq(hash2.poseidon([a, b + FIELD_SIZE]), two, "second of two");
        uint256 three = hash3.poseidon([a, b, c]);
        eq(hash3.poseidon([a + FIELD_SIZE, b, c]), three, "first of three");
        eq(hash3.poseidon([a, b + FIELD_SIZE, c]), three, "second of three");
        eq(hash3.poseidon([a, b, c + FIELD_SIZE]), three, "third of three");
    }

    function testFuzzTreesRefuseThoseInputs(uint256 x) external {
        uint256 large = field(x) + FIELD_SIZE;
        bytes memory refusal = abi.encodeWithSelector(V.NotBelowFieldSize.selector, large);
        vm.expectRevert(refusal);
        trees.addNote(large);
        vm.expectRevert(refusal);
        trees.addKeys(address(1), large, 1);
        vm.expectRevert(refusal);
        trees.addKeys(address(1), 1, large);
        vm.expectRevert(refusal);
        trees.setApprovedRoot(large, 1);
    }

    function testFieldLimit() external {
        trees.addNote(FIELD_SIZE - 1);
        trees.addKeys(address(1), FIELD_SIZE - 1, FIELD_SIZE - 1);
        trees.setApprovedRoot(FIELD_SIZE - 1, 1);
        vm.expectRevert(abi.encodeWithSelector(V.NotBelowFieldSize.selector, FIELD_SIZE));
        trees.addNote(FIELD_SIZE);
    }
}
