// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-019
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {TreeBase} from "./TreeBase.sol";

/// @notice Opens the library to tests, with calldata as in the vault.
contract BindingsHarness {
    function depositHash(
        Bindings.VaultId calldata id,
        V.DepositTerms calldata terms,
        bytes calldata envelope,
        bytes calldata approvalsRecord
    ) external pure returns (bytes32) {
        return Bindings.depositHash(id, terms, envelope, approvalsRecord);
    }

    function withdrawalHash(
        Bindings.VaultId calldata id,
        V.WithdrawTerms calldata terms,
        bytes[] calldata envelopes
    ) external pure returns (bytes32) {
        return Bindings.withdrawalHash(id, terms, envelopes);
    }

    function contextOf(bytes32 hash) external pure returns (uint256) {
        return Bindings.contextOf(hash);
    }

    function requireSigner(address signer, bytes32 digest, bytes calldata signature) external pure {
        Bindings.requireSigner(signer, digest, signature);
    }
}

/// @notice Compares every value of the app's shared calls, and changes each hashed field once.
contract BindingsTest is TreeBase {
    uint256 constant ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;

    BindingsHarness bindings;
    string calls;

    function setUp() public override {
        bindings = new BindingsHarness();
        calls = vm.readFile("test/vectors/calls.json");
    }

    // ---------------------------------------------------------------------------------------------
    // Reading the file
    // ---------------------------------------------------------------------------------------------

    function num(string memory key) internal view returns (uint256) {
        return vm.parseJsonUint(calls, key);
    }

    /// @dev Read as a number, because the file writes the zero address as `0x0`.
    function addr(string memory key) internal view returns (address) {
        return address(uint160(num(key)));
    }

    function word(string memory key) internal view returns (bytes32) {
        return vm.parseJsonBytes32(calls, key);
    }

    function data(string memory key) internal view returns (bytes memory) {
        return vm.parseJsonBytes(calls, key);
    }

    function vaultId() internal view returns (Bindings.VaultId memory) {
        return Bindings.VaultId(num(".vault.chain"), addr(".vault.vault"), word(".vault.configId"));
    }

    function depositTerms() internal view returns (V.DepositTerms memory) {
        return V.DepositTerms({
            funder: addr(".deposit.terms.funder"),
            commitment: num(".deposit.terms.commitment"),
            value: num(".deposit.terms.value"),
            fee: num(".deposit.terms.fee"),
            feeRecipient: addr(".deposit.terms.feeRecipient"),
            deadline: num(".deposit.terms.deadline")
        });
    }

    function withdrawTerms(uint256 i)
        internal
        view
        returns (V.WithdrawTerms memory terms, bytes[] memory envelopes)
    {
        string memory path = string.concat(".withdrawals[", vm.toString(i), "].terms.");
        uint256 inputs = num(string.concat(path, "shape[0]"));
        uint256 outputs = num(string.concat(path, "shape[1]"));
        terms = V.WithdrawTerms({
            shape: 256 * inputs + outputs,
            destination: addr(string.concat(path, "destination")),
            amountOut: num(string.concat(path, "amountOut")),
            fee: num(string.concat(path, "fee")),
            feeRecipient: addr(string.concat(path, "feeRecipient")),
            adapter: addr(string.concat(path, "adapter")),
            quoteId: word(string.concat(path, "quoteId")),
            deadline: num(string.concat(path, "deadline"))
        });
        envelopes = new bytes[](outputs);
        for (uint256 e; e < outputs; e++) {
            envelopes[e] = data(string.concat(path, "envelopes[", vm.toString(e), "]"));
        }
    }

    function registration() internal view returns (Bindings.Registration memory) {
        return Bindings.Registration({
            keystore: addr(".register.message.keystore"),
            owner: addr(".register.message.owner"),
            nullifyingKeyHash: num(".register.message.nullifyingKeyHash"),
            authDigest: num(".register.message.authDigest"),
            viewingKey: word(".register.message.viewingKey"),
            nonce: num(".register.message.nonce"),
            deadline: num(".register.message.deadline")
        });
    }

    // ---------------------------------------------------------------------------------------------
    // The app's values
    // ---------------------------------------------------------------------------------------------

    function testDeposit() external view {
        bytes32 hash = bindings.depositHash(
            vaultId(),
            depositTerms(),
            data(".deposit.terms.envelope"),
            data(".deposit.terms.aspEnvelope")
        );
        require(hash == word(".deposit.nonce"), "hash");
        eq(bindings.contextOf(hash), num(".deposit.context"), "context");
    }

    /// @dev One 1x1 without a fee, and one 2x5 with a fee, an adapter and a quote ID.
    function testWithdrawals() external view {
        for (uint256 i; i < 2; i++) {
            string memory path = string.concat(".withdrawals[", vm.toString(i), "]");
            (V.WithdrawTerms memory terms, bytes[] memory envelopes) = withdrawTerms(i);
            bytes32 hash = bindings.withdrawalHash(vaultId(), terms, envelopes);
            require(hash == word(string.concat(path, ".hash")), "hash");
            eq(bindings.contextOf(hash), num(string.concat(path, ".context")), "context");
        }
    }

    function testRunningHashes() external view {
        uint256[] memory nullifiers = vm.parseJsonUintArray(calls, ".spent.nullifiers");
        eq(nullifiers.length, 3, "nullifiers");
        bytes32 running;
        for (uint256 i; i < nullifiers.length; i++) {
            running = Bindings.nextSpent(running, nullifiers[i]);
        }
        require(running == word(".spent.running"), "spent");

        running = 0;
        for (uint256 i; i < 2; i++) {
            string memory path = string.concat(".delivered.outputs[", vm.toString(i), "].");
            running = Bindings.nextDelivered(
                running,
                num(string.concat(path, "leaf")),
                num(string.concat(path, "cm")),
                keccak256(data(string.concat(path, "envelope")))
            );
        }
        require(running == word(".delivered.running"), "delivered");
    }

    function testRegisterSignature() external view {
        Bindings.VaultId memory id = vaultId();
        require(id.configId == word(".register.message.configId"), "configId");
        Bindings.Registration memory message = registration();
        bytes memory signature = data(".register.signature");
        bindings.requireSigner(message.owner, Bindings.registerDigest(id, message), signature);
    }

    // ---------------------------------------------------------------------------------------------
    // Every field counts
    // ---------------------------------------------------------------------------------------------

    /// @dev Adds one to one word of an ABI-encoded value without dynamic parts.
    function bump(bytes memory encoded, uint256 index) internal pure {
        assembly ("memory-safe") {
            let slot := add(add(encoded, 32), mul(index, 32))
            mstore(slot, add(mload(slot), 1))
        }
    }

    function bumped(Bindings.VaultId memory id, uint256 field)
        internal
        pure
        returns (Bindings.VaultId memory)
    {
        bytes memory encoded = abi.encode(id);
        bump(encoded, field);
        return abi.decode(encoded, (Bindings.VaultId));
    }

    function testEveryDepositFieldCounts() external view {
        bytes memory note = data(".deposit.terms.envelope");
        bytes memory record = data(".deposit.terms.aspEnvelope");
        bytes32 real = word(".deposit.nonce");
        for (uint256 i; i < 6; i++) {
            bytes memory encoded = abi.encode(depositTerms());
            eq(encoded.length, 6 * 32, "fields");
            bump(encoded, i);
            V.DepositTerms memory terms = abi.decode(encoded, (V.DepositTerms));
            require(bindings.depositHash(vaultId(), terms, note, record) != real, "terms");
        }
        for (uint256 i; i < 3; i++) {
            Bindings.VaultId memory id = bumped(vaultId(), i);
            require(bindings.depositHash(id, depositTerms(), note, record) != real, "vault");
        }
        require(bindings.depositHash(vaultId(), depositTerms(), record, note) != real, "order");
        note[313] ^= 0x01;
        require(bindings.depositHash(vaultId(), depositTerms(), note, record) != real, "note");
        note[313] ^= 0x01;
        record[0] ^= 0x01;
        require(bindings.depositHash(vaultId(), depositTerms(), note, record) != real, "record");
    }

    function testEveryWithdrawalFieldCounts() external view {
        (V.WithdrawTerms memory real, bytes[] memory envelopes) = withdrawTerms(1);
        bytes32 hash = word(".withdrawals[1].hash");
        for (uint256 i; i < 8; i++) {
            bytes memory encoded = abi.encode(real);
            eq(encoded.length, 8 * 32, "fields");
            bump(encoded, i);
            V.WithdrawTerms memory terms = abi.decode(encoded, (V.WithdrawTerms));
            require(bindings.withdrawalHash(vaultId(), terms, envelopes) != hash, "terms");
        }
        for (uint256 i; i < 3; i++) {
            Bindings.VaultId memory id = bumped(vaultId(), i);
            require(bindings.withdrawalHash(id, real, envelopes) != hash, "vault");
        }
        for (uint256 i; i < 5; i++) {
            envelopes[i][100] ^= 0x01;
            require(bindings.withdrawalHash(vaultId(), real, envelopes) != hash, "envelope");
            envelopes[i][100] ^= 0x01;
        }
        (envelopes[0], envelopes[1]) = (envelopes[1], envelopes[0]);
        require(bindings.withdrawalHash(vaultId(), real, envelopes) != hash, "order");
    }

    function testEveryRegistrationFieldCounts() external view {
        bytes32 real = Bindings.registerDigest(vaultId(), registration());
        for (uint256 i; i < 7; i++) {
            bytes memory encoded = abi.encode(registration());
            eq(encoded.length, 7 * 32, "fields");
            bump(encoded, i);
            Bindings.Registration memory message = abi.decode(encoded, (Bindings.Registration));
            require(Bindings.registerDigest(vaultId(), message) != real, "message");
        }
        for (uint256 i; i < 3; i++) {
            Bindings.VaultId memory id = bumped(vaultId(), i);
            require(Bindings.registerDigest(id, registration()) != real, "vault");
        }
    }

    /// @dev Foundry's own EIP-712 encoder gives the same digest as the library.
    function testPublicReturnMatchesFoundry() external view {
        string memory json = string.concat(
            '{"types":{"EIP712Domain":[{"name":"name","type":"string"},{"name":"version","type":"string"},{"name":"chainId","type":"uint256"},{"name":"verifyingContract","type":"address"}],',
            '"PublicReturn":[{"name":"configId","type":"bytes32"},{"name":"nullifier","type":"uint256"},{"name":"fee","type":"uint256"},{"name":"feeRecipient","type":"address"},{"name":"deadline","type":"uint256"}]},',
            '"primaryType":"PublicReturn","domain":{"name":"Galeon","version":"1","chainId":"84532","verifyingContract":"0x1111111111111111111111111111111111111111"},',
            '"message":{"configId":"0xf077317eccf5b557f0cd58260184e05c321da559691d25d0e52c35f2365238fd","nullifier":"7","fee":"10000","feeRecipient":"0x4444444444444444444444444444444444444444","deadline":"1800000000"}}'
        );
        address recipient = 0x4444444444444444444444444444444444444444;
        bytes32 digest = Bindings.publicReturnDigest(vaultId(), 7, 10000, recipient, 1800000000);
        require(digest == vm.eip712HashTypedData(json), "digest");

        // Each field changes it.
        Bindings.VaultId memory id = vaultId();
        require(digest != Bindings.publicReturnDigest(id, 8, 10000, recipient, 1800000000), "1");
        require(digest != Bindings.publicReturnDigest(id, 7, 10001, recipient, 1800000000), "2");
        require(digest != Bindings.publicReturnDigest(id, 7, 10000, address(1), 1800000000), "3");
        require(digest != Bindings.publicReturnDigest(id, 7, 10000, recipient, 1800000001), "4");
        for (uint256 i; i < 3; i++) {
            id = bumped(vaultId(), i);
            bytes32 other = Bindings.publicReturnDigest(id, 7, 10000, recipient, 1800000000);
            require(digest != other, "vault");
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Edges
    // ---------------------------------------------------------------------------------------------

    function testContextIsReducedAndNeverZero() external {
        eq(bindings.contextOf(bytes32(uint256(1))), 1, "1");
        eq(bindings.contextOf(bytes32(FIELD_SIZE - 1)), FIELD_SIZE - 1, "r - 1");
        eq(bindings.contextOf(bytes32(FIELD_SIZE + 5)), 5, "r + 5");
        for (uint256 i; i < 2; i++) {
            vm.expectRevert(abi.encodeWithSelector(V.ZeroContext.selector));
            bindings.contextOf(bytes32(FIELD_SIZE * i));
        }
    }

    function refuse(address signer, bytes32 digest, bytes memory signature) internal {
        vm.expectRevert(abi.encodeWithSelector(V.InvalidSignature.selector));
        bindings.requireSigner(signer, digest, signature);
    }

    function testSignatures() external {
        uint256 key = 0xa11ce;
        address signer = vm.addr(key);
        bytes32 digest = keccak256("digest");
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        bindings.requireSigner(signer, digest, abi.encodePacked(r, s, v));

        refuse(address(1), digest, abi.encodePacked(r, s, v));
        refuse(signer, keccak256("other"), abi.encodePacked(r, s, v));
        refuse(signer, digest, "");
        refuse(signer, digest, abi.encodePacked(r, s));
        refuse(signer, digest, abi.encodePacked(r, s, v, v));
        // The other form of the same signature.
        refuse(signer, digest, abi.encodePacked(r, bytes32(ORDER - uint256(s)), uint8(55 - v)));
        refuse(signer, digest, abi.encodePacked(r, s, uint8(v - 27)));
        // Nothing recovers to the zero address, not even for that address.
        refuse(address(0), digest, abi.encodePacked(r, s, uint8(0)));
        refuse(address(0), digest, new bytes(65));
    }
}
