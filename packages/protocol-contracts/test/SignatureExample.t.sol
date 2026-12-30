// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-061
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {BindingsHarness} from "./Bindings.t.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

interface ExampleVm {
    function deriveKey(
        string calldata phrase,
        string calldata path,
        uint32 index,
        string calldata language
    ) external pure returns (uint256);
    function parseJsonString(string calldata json, string calldata key)
        external
        pure
        returns (string memory);
    function parseJsonAddress(string calldata json, string calldata key)
        external
        pure
        returns (address);
}

/// @notice The shared example of a signed public return, `test/vectors/public-return-signature.json`.
/// Foundry makes its digest and signature again, and the vault's own code accepts them for the domain of the
/// example. No vault is at that address, so a vault at another one shows the whole call with the same key and
/// fields. `scripts/abi-vectors.mjs` makes the example with ethers.
contract SignatureExampleTest is VaultBase {
    ExampleVm constant cheats = ExampleVm(address(vm));
    string constant MESSAGE = ".typedData.message.";
    string constant DOMAIN = ".typedData.domain.";

    string json;
    BindingsHarness bindings;
    VaultHarness target;
    bytes signature;
    uint256 key;

    // The signed values. Tests change one.
    Bindings.VaultId id;
    uint256 nullifier;
    V.PublicReturnTerms terms;

    function setUp() public override {
        super.setUp();
        json = vm.readFile("test/vectors/public-return-signature.json");
        signature = vm.parseJsonBytes(json, ".signature");
        key = keyOfTheExample();
        bindings = new BindingsHarness();
        target = newHarness();
        target.setRoot(V.Tree.Keystore, 12);
        target.setIssued(99);
        vm.chainId(vm.parseJsonUint(json, string.concat(DOMAIN, "chainId")));
        reset();
    }

    /// @dev The last number of the path is the index, which Foundry takes by itself.
    function keyOfTheExample() internal view returns (uint256) {
        bytes memory path = bytes(cheats.parseJsonString(json, ".signer.path"));
        require(path[path.length - 2] == "/" && path[path.length - 1] == "0", "index");
        assembly ("memory-safe") {
            mstore(path, sub(mload(path), 1))
        }
        return cheats.deriveKey(
            cheats.parseJsonString(json, ".signer.phrase"),
            string(path),
            0,
            cheats.parseJsonString(json, ".signer.language")
        );
    }

    function number(string memory field) internal view returns (uint256) {
        return vm.parseJsonUint(json, string.concat(MESSAGE, field));
    }

    function reset() internal {
        id = Bindings.VaultId({
            chainId: vm.parseJsonUint(json, string.concat(DOMAIN, "chainId")),
            vault: cheats.parseJsonAddress(json, string.concat(DOMAIN, "verifyingContract")),
            configId: vm.parseJsonBytes32(json, string.concat(MESSAGE, "configId"))
        });
        nullifier = number("nullifier");
        terms = V.PublicReturnTerms({
            commitment: 99,
            keystoreRoot: 12,
            owner: cheats.parseJsonAddress(json, ".signer.address"),
            value: 75e6,
            label: 88,
            fee: number("fee"),
            feeRecipient: cheats.parseJsonAddress(json, string.concat(MESSAGE, "feeRecipient")),
            deadline: number("deadline")
        });
    }

    function digest() internal view returns (bytes32) {
        return
            Bindings.publicReturnDigest(
                id, nullifier, terms.fee, terms.feeRecipient, terms.deadline
            );
    }

    function sign(bytes32 message) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, message);
        return abi.encodePacked(r, s, v);
    }

    function testFoundryMakesTheExample() external view {
        bytes32 expected = vm.parseJsonBytes32(json, ".digest");
        require(digest() == expected, "digest");
        require(vm.addr(key) == terms.owner, "owner");
        require(keccak256(sign(expected)) == keccak256(signature), "signature");
        require(id.configId == target.configId() && terms.fee != 0, "configId and fee");
        string memory encodedType = cheats.parseJsonString(json, ".type");
        require(keccak256(bytes(encodedType)) == Bindings.PUBLIC_RETURN_TYPE, "type");
    }

    /// @dev Each value of the domain and of the message counts.
    function testTheVaultsCodeAcceptsTheExample() external {
        bindings.requireSigner(terms.owner, digest(), signature);
        for (uint256 i; i < 7; i++) {
            if (i == 0) id.chainId += 1;
            if (i == 1) id.vault = address(target);
            if (i == 2) id.configId ^= bytes32(uint256(1));
            if (i == 3) nullifier += 1;
            if (i == 4) terms.fee += 1;
            if (i == 5) terms.feeRecipient = STRANGER;
            if (i == 6) terms.deadline += 1;
            bytes32 other = digest();
            expect(abi.encodeWithSelector(V.InvalidSignature.selector));
            bindings.requireSigner(terms.owner, other, signature);
            reset();
        }
    }

    function send(bytes memory signed, bytes4 error_) internal {
        bytes memory proof = realProof("publicReturn");
        vm.prank(STRANGER);
        expect(abi.encodeWithSelector(error_));
        target.publicReturn(nullifier, terms, signed, proof);
    }

    /// @dev The proof was made for other values, so a call with a good signature ends at `InvalidProof`.
    function testAWholeCallWithTheSameFields() external {
        send(signature, V.InvalidSignature.selector); // signed for another address
        id.vault = address(target);
        send(sign(digest()), V.InvalidProof.selector);
    }
}
