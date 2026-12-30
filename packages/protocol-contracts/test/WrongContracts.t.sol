// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-037
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {Vm} from "./TreeBase.sol";
import {VaultBase} from "./VaultBase.sol";

/// @notice A contract that gives one fixed answer to every call. It stands for a wrong address, and never
/// for a part of a working vault.
contract FixedAnswer {
    bytes private answer;
    bool private fails;

    constructor(bytes memory answer_, bool fails_) {
        answer = answer_;
        fails = fails_;
    }

    fallback(bytes calldata) external returns (bytes memory) {
        bytes memory data = answer;
        if (fails) {
            assembly ("memory-safe") {
                revert(add(data, 32), mload(data))
            }
        }
        return data;
    }
}

/// @notice A contract with both hash functions and other results, as Poseidon over another field has.
contract OtherHash {
    function poseidon(uint256[2] calldata inputs) external pure returns (uint256) {
        return uint256(keccak256(abi.encode(inputs))) >> 8;
    }

    function poseidon(uint256[3] calldata inputs) external pure returns (uint256) {
        return uint256(keccak256(abi.encode(inputs))) >> 8;
    }
}

/// @notice The vault is only deployed with the hash contracts and verifiers it was written for. Every
/// refusal is `WrongSetting`, also when the wrong contract reverts or answers something else. The code
/// contract checks them in its constructor, so no proxy is needed here.
contract WrongContractsTest is VaultBase {
    // Words of the fixed values: two hashes, then the verifiers of deposits, withdrawals and public
    // returns.
    uint256 constant FIRST = 4;
    uint256 constant LAST = 8;
    uint8 constant STATIC_CALL = 3; // how Foundry names the kind of a call

    function wordOf(bytes memory encoded, uint256 word) internal pure returns (address account) {
        assembly ("memory-safe") {
            account := mload(add(encoded, mul(add(word, 1), 32)))
        }
    }

    function setWord(bytes memory encoded, uint256 word, address account) internal pure {
        assembly ("memory-safe") {
            mstore(add(encoded, mul(add(word, 1), 32)), account)
        }
    }

    function deployVault(bytes calldata encoded) external returns (address) {
        return address(new UpgradeableGaleonVault(abi.decode(encoded, (GaleonVault.Fixed))));
    }

    /// @dev With the gas of one transaction, because a hash contract uses all it gets when it doesn't know
    /// the function. What is left must still be enough for the error.
    function refuse(bytes memory encoded) internal {
        expect(abi.encodeWithSelector(GaleonVault.WrongSetting.selector));
        this.deployVault{gas: 10_000_000}(encoded);
    }

    /// @dev Puts one contract in each of the five places in turn.
    function refuseEverywhere(address account) internal {
        for (uint256 word = FIRST; word <= LAST; word++) {
            bytes memory encoded = abi.encode(fixedValues);
            setWord(encoded, word, account);
            refuse(encoded);
        }
    }

    function testTheRightContracts() external {
        address other = this.deployVault{gas: 10_000_000}(abi.encode(fixedValues));
        require(other.code.length != 0, "not deployed");
    }

    /// @dev One call to each contract, with exactly these bytes, and none that can change anything.
    function testTheQuestions() external {
        bytes[5] memory questions = [
            abi.encodeWithSignature("poseidon(uint256[2])", 1, 2),
            abi.encodeWithSignature("poseidon(uint256[3])", 1, 2, 3),
            question("verifyProof(uint256[4],uint256[8],uint256[4],uint256[4])", 4),
            question("verifyProof(uint256[4],uint256[8],uint256[4],uint256[8])", 8),
            question("verifyProof(uint256[4],uint256[8],uint256[4],uint256[7])", 7)
        ];
        bytes memory encoded = abi.encode(fixedValues);
        watch();
        address other = this.deployVault(encoded);
        Vm.AccountAccess[] memory calls = vm.stopAndReturnStateDiff();
        uint256 found;
        for (uint256 i; i < calls.length; i++) {
            // Not the calls of the verifiers to the curve operations.
            if (calls[i].accessor != other || calls[i].kind != STATIC_CALL) continue;
            require(calls[i].account == wordOf(encoded, FIRST + found), "contract");
            require(keccak256(calls[i].data) == keccak256(questions[found]), "question");
            found++;
        }
        eq(found, 5, "calls");
    }

    function question(string memory signature, uint256 signals)
        internal
        pure
        returns (bytes memory)
    {
        return bytes.concat(bytes4(keccak256(bytes(signature))), new bytes(512 + 32 * signals));
    }

    function testEverySwappedPair() external {
        uint256 pairs;
        for (uint256 one = FIRST; one < LAST; one++) {
            for (uint256 two = one + 1; two <= LAST; two++) {
                bytes memory encoded = abi.encode(fixedValues);
                address first = wordOf(encoded, one);
                setWord(encoded, one, wordOf(encoded, two));
                setWord(encoded, two, first);
                refuse(encoded);
                pairs++;
            }
        }
        eq(pairs, 10, "pairs");
    }

    /// @dev One contract in two places, with the other one missing.
    function testOneContractInTwoPlaces() external {
        for (uint256 from = FIRST; from <= LAST; from++) {
            for (uint256 to = FIRST; to <= LAST; to++) {
                if (from == to) continue;
                bytes memory encoded = abi.encode(fixedValues);
                setWord(encoded, to, wordOf(encoded, from));
                refuse(encoded);
            }
        }
    }

    function testAHashWithOtherResults() external {
        address other = address(new OtherHash());
        for (uint256 word = FIRST; word < FIRST + 2; word++) {
            bytes memory encoded = abi.encode(fixedValues);
            setWord(encoded, word, other);
            refuse(encoded);
        }
    }

    function testAnAnswerOfNothing() external {
        refuseEverywhere(address(new FixedAnswer("", false)));
    }

    function testAnAnswerOfTrue() external {
        refuseEverywhere(address(new FixedAnswer(abi.encode(true), false)));
    }

    /// @dev `true` in a form that isn't a valid boolean.
    function testAnAnswerThatIsNoBoolean() external {
        refuseEverywhere(address(new FixedAnswer(abi.encode(2), false)));
        refuseEverywhere(address(new FixedAnswer(abi.encode(uint256(1) << 255), false)));
    }

    /// @dev The right value for each place, one byte short, one byte long and one word long.
    function testAnAnswerOfAnotherLength() external {
        for (uint256 word = FIRST; word <= LAST; word++) {
            bytes memory right = abi.encode(rightAnswer(word));
            bytes[3] memory answers =
                [new bytes(31), bytes.concat(right, hex"00"), bytes.concat(right, new bytes(32))];
            for (uint256 i; i < 31; i++) {
                answers[0][i] = right[i];
            }
            for (uint256 i; i < 3; i++) {
                bytes memory encoded = abi.encode(fixedValues);
                setWord(encoded, word, address(new FixedAnswer(answers[i], false)));
                refuse(encoded);
            }
        }
    }

    /// @dev A revert that carries the right value is still a revert.
    function testARevertWithTheRightAnswer() external {
        for (uint256 word = FIRST; word <= LAST; word++) {
            bytes memory encoded = abi.encode(fixedValues);
            bytes memory right = abi.encode(rightAnswer(word));
            setWord(encoded, word, address(new FixedAnswer(right, true)));
            refuse(encoded);
        }
    }

    /// @dev What the constructor can't notice: a contract that gives the right answer to its one question
    /// and is wrong otherwise. Whoever deploys the vault must also compare the code of all five.
    function testTheRightAnswerIsAllItSees() external {
        for (uint256 word = FIRST; word <= LAST; word++) {
            bytes memory encoded = abi.encode(fixedValues);
            bytes memory right = abi.encode(rightAnswer(word));
            setWord(encoded, word, address(new FixedAnswer(right, false)));
            this.deployVault{gas: 10_000_000}(encoded);
        }
    }

    /// @dev The approved hashes of (1, 2) and (1, 2, 3), read from the wallet library's values. A verifier
    /// must answer false.
    function rightAnswer(uint256 word) internal view returns (uint256) {
        if (word > FIRST + 1) return 0;
        string memory file = "test/vectors/poseidon.json";
        string memory item = word == FIRST ? "$[2]" : "$[102]";
        uint256[] memory inputs = this.readNumbers(file, string.concat(item, ".inputs"));
        eq(inputs.length, word == FIRST ? 2 : 3, "number of inputs");
        for (uint256 i; i < inputs.length; i++) {
            eq(inputs[i], i + 1, "inputs");
        }
        return this.readNumber(file, string.concat(item, ".hash"));
    }
}
