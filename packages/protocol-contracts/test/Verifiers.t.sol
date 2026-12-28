// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-017
pragma solidity 0.8.39;

import {FIELD_SIZE} from "../src/Poseidon.sol";
import {IDepositVerifier, IPublicReturnVerifier, IWithdrawalVerifier} from "../src/Verifiers.sol";
import {TreeBase} from "./TreeBase.sol";

/// @notice The three generated verifiers with one real proof each, and with altered ones. Calls are
/// joined by hand, so that one test can run over all three.
contract VerifiersTest is TreeBase {
    // Order of the base field, where the coordinates live, in two words.
    uint256 constant Q_HIGH = 0x1a0111ea397fe69a4b1ba7b6434bacd7;
    uint256 constant Q_LOW = 0x64774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaab;

    // On the curve, outside the subgroup of prime order: x = 4 in G1 and x = 2 in G2.
    bytes constant OUTSIDE_G1 =
        hex"00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000a989badd40d6212b33cffc3f3763e9bc760f988c9926b26da9dd85e928483446346b8ed00e1de5d5ea93e354abe706c";
    bytes constant OUTSIDE_G2 =
        hex"000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000013a59858b6809fca4d9a3b6539246a70051a3c88899964a42bc9a69cf9acdd9dd387cfa9086b894185b9a46a402be730000000000000000000000000000000002d27e0ec3356299a346a09ad7dc4ef68a483c3aed53f9139d2f929a3eecebf72082e5e58c6da24ee32e03040c406d4f";

    struct Case {
        string name;
        address verifier;
        bytes4 selector;
        bytes32 codeHash; // SHA-256 of the creation code
        bytes proof;
        uint256[] signals;
    }

    Case[3] internal cases;

    function setUp() public override {
        load(
            0,
            "deposit",
            IDepositVerifier.verifyProof.selector,
            0x111a3809dbe6493dd695a687cc6a1eb0a677f0f4f2dce4fb615a644b4b2cc8e6
        );
        load(
            1,
            "withdrawal",
            IWithdrawalVerifier.verifyProof.selector,
            0xea58d51d5e95b152370d9914060007d3ff434be4595b1d8ef80674ad002a39d7
        );
        load(
            2,
            "publicReturn",
            IPublicReturnVerifier.verifyProof.selector,
            0xae24852b89f4abdad868dd0430aa51b68cdc8692ca8324cce9dbf62694dde7b0
        );
    }

    function load(uint256 i, string memory name, bytes4 selector, bytes32 codeHash) internal {
        bytes memory code = vm.parseJsonBytes(
            vm.readFile("generated/verifiers.json"),
            string.concat(".verifiers.", name, ".creationCode")
        );
        require(sha256(code) == codeHash, "code");
        string memory proofs = vm.readFile("test/vectors/proofs.json");
        cases[i] = Case({
            name: name,
            verifier: deploy(code),
            selector: selector,
            codeHash: codeHash,
            proof: vm.parseJsonBytes(proofs, string.concat(".", name, ".proof")),
            signals: vm.parseJsonUintArray(proofs, string.concat(".", name, ".signals"))
        });
        require(cases[i].proof.length == 512, "proof length");
    }

    /// @dev The curve operations use all the gas they get when they refuse a point, so it has a limit.
    function verify(uint256 i, bytes memory proof, uint256[] memory signals)
        internal
        view
        returns (bool)
    {
        (bool success, bytes memory answer) = cases[i].verifier.staticcall{gas: 1_000_000}(
            abi.encodePacked(cases[i].selector, proof, signals)
        );
        require(success && answer.length == 32, "the call failed");
        return abi.decode(answer, (bool));
    }

    function accept(uint256 i) internal view {
        require(verify(i, cases[i].proof, cases[i].signals), cases[i].name);
    }

    function refuse(uint256 i, bytes memory proof) internal view {
        require(!verify(i, proof, cases[i].signals), cases[i].name);
    }

    /// @dev A copy with other bytes from `from` on.
    function replaced(bytes memory data, uint256 from, bytes memory part)
        internal
        pure
        returns (bytes memory out)
    {
        out = bytes.concat(data);
        for (uint256 i; i < part.length; i++) {
            out[from + i] = part[i];
        }
    }

    function slice(bytes memory data, uint256 from, uint256 length)
        internal
        pure
        returns (bytes memory out)
    {
        out = new bytes(length);
        for (uint256 i; i < length; i++) {
            out[i] = data[from + i];
        }
    }

    /// @dev The opposite of a coordinate: q - y.
    function negated(bytes memory y) internal pure returns (bytes memory) {
        (uint256 high, uint256 low) = abi.decode(y, (uint256, uint256));
        unchecked {
            uint256 borrow = low > Q_LOW ? 1 : 0;
            return abi.encode(Q_HIGH - high - borrow, Q_LOW - low);
        }
    }

    /// @dev The same coordinate plus q, which is another way to write the same point.
    function plusOrder(bytes memory y) internal pure returns (bytes memory) {
        (uint256 high, uint256 low) = abi.decode(y, (uint256, uint256));
        unchecked {
            uint256 sum = low + Q_LOW;
            return abi.encode(high + Q_HIGH + (sum < low ? 1 : 0), sum);
        }
    }

    function testRealProofs() external view {
        for (uint256 i; i < 3; i++) {
            accept(i);
        }
    }

    function testEverySignal() external view {
        for (uint256 i; i < 3; i++) {
            uint256[] memory signals = cases[i].signals;
            for (uint256 s; s < signals.length; s++) {
                uint256 real = signals[s];
                uint256[6] memory others = [
                    real + 1,
                    real - 1,
                    0,
                    real + FIELD_SIZE, // the same number to the curve operations
                    FIELD_SIZE,
                    type(uint256).max
                ];
                for (uint256 o; o < others.length; o++) {
                    signals[s] = others[o];
                    require(!verify(i, cases[i].proof, signals), "altered signal");
                }
                signals[s] = real;
            }
            require(verify(i, cases[i].proof, signals), "real signals");
        }
    }

    function testFuzzSignal(uint256 which, uint256 value) external view {
        uint256 i = which % 3;
        uint256[] memory signals = cases[i].signals;
        uint256 s = (which >> 8) % signals.length;
        if (value == signals[s]) return;
        signals[s] = value;
        require(!verify(i, cases[i].proof, signals), "altered signal");
    }

    function testSwappedSignals() external view {
        for (uint256 i; i < 3; i++) {
            uint256[] memory signals = cases[i].signals;
            for (uint256 s = 1; s < signals.length; s++) {
                (signals[s - 1], signals[s]) = (signals[s], signals[s - 1]);
                require(!verify(i, cases[i].proof, signals), "swapped signals");
                (signals[s - 1], signals[s]) = (signals[s], signals[s - 1]);
            }
        }
    }

    /// @dev One changed bit in each word leaves the curve or the range of a coordinate.
    function testEveryWordOfEveryPoint() external view {
        for (uint256 i; i < 3; i++) {
            for (uint256 word; word < 16; word++) {
                bytes memory proof = bytes.concat(cases[i].proof);
                proof[word * 32 + 31] ^= 0x01;
                refuse(i, proof);
                proof[word * 32 + 31] ^= 0x01;
                proof[word * 32] ^= 0x80;
                refuse(i, proof);
            }
        }
    }

    /// @dev Points that are valid on their own, and wrong for this proof.
    function testEveryPointReplacedByAValidOne() external view {
        for (uint256 i; i < 3; i++) {
            bytes memory proof = cases[i].proof;
            bytes memory other = cases[(i + 1) % 3].proof;
            refuse(i, replaced(proof, 0, slice(other, 0, 128)));
            refuse(i, replaced(proof, 128, slice(other, 128, 256)));
            refuse(i, replaced(proof, 384, slice(other, 384, 128)));

            // Opposites. In G2 both halves of y change sign.
            refuse(i, replaced(proof, 64, negated(slice(proof, 64, 64))));
            refuse(i, replaced(proof, 448, negated(slice(proof, 448, 64))));
            bytes memory y =
                bytes.concat(negated(slice(proof, 256, 64)), negated(slice(proof, 320, 64)));
            refuse(i, replaced(proof, 256, y));

            // A and C swapped, and each point at infinity.
            bytes memory swapped = replaced(proof, 0, slice(proof, 384, 128));
            refuse(i, replaced(swapped, 384, slice(proof, 0, 128)));
            refuse(i, replaced(proof, 0, new bytes(128)));
            refuse(i, replaced(proof, 128, new bytes(256)));
            refuse(i, replaced(proof, 384, new bytes(128)));
            refuse(i, new bytes(512));
        }
    }

    /// @dev A coordinate at or above the order of the base field is refused, not reduced.
    function testEveryCoordinatePlusTheOrder() external view {
        for (uint256 i; i < 3; i++) {
            for (uint256 from; from < 512; from += 64) {
                bytes memory proof = cases[i].proof;
                refuse(i, replaced(proof, from, plusOrder(slice(proof, from, 64))));
            }
        }
    }

    function testPointsOutsideTheSubgroup() external view {
        // Adding them works, so they are on the curve: 0x0b adds in G1 and 0x0d in G2.
        (bool onG1, bytes memory sum1) =
            address(0x0b).staticcall(bytes.concat(OUTSIDE_G1, OUTSIDE_G1));
        (bool onG2, bytes memory sum2) =
            address(0x0d).staticcall(bytes.concat(OUTSIDE_G2, OUTSIDE_G2));
        require(onG1 && sum1.length == 128 && onG2 && sum2.length == 256, "not on the curve");

        for (uint256 i; i < 3; i++) {
            refuse(i, replaced(cases[i].proof, 0, OUTSIDE_G1));
            refuse(i, replaced(cases[i].proof, 128, OUTSIDE_G2));
            refuse(i, replaced(cases[i].proof, 384, OUTSIDE_G1));
        }
    }

    /// @dev With its own signals, cut or filled with zeros to the right number, and with those of the
    /// verifier's circuit.
    function testProofOfAnotherCircuit() external view {
        for (uint256 i; i < 3; i++) {
            for (uint256 other; other < 3; other++) {
                if (other == i) continue;
                refuse(i, cases[other].proof);
                uint256[] memory signals = new uint256[](cases[i].signals.length);
                for (uint256 s; s < signals.length && s < cases[other].signals.length; s++) {
                    signals[s] = cases[other].signals[s];
                }
                require(!verify(i, cases[other].proof, signals), "another circuit");
            }
        }
    }
}
