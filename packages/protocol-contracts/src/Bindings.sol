// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-018
pragma solidity 0.8.39;

import {IGaleonVault as V} from "./IGaleonVault.sol";
import {FIELD_SIZE} from "./Poseidon.sol";

/// @title What ties a call to its proof or signature
/// @notice Contexts, running hashes and the owner's EIP-712 signatures. Every hash is Keccak-256 over
/// 32-byte words, and the first word of each context and running hash is a tag.
/// @dev Pure functions that take every value they hash. The vault gives them its own chain ID, address
/// and `configId`, never values from a caller.
library Bindings {
    /// @dev The three words that name one vault, in this order.
    struct VaultId {
        uint256 chainId;
        address vault;
        bytes32 configId;
    }

    bytes32 internal constant DEPOSIT_TAG = keccak256("Galeon/deposit/1");
    bytes32 internal constant TRANSACT_TAG = keccak256("Galeon/transact/1");
    bytes32 internal constant DELIVERIES_TAG = keccak256("Galeon/deliveries/1");
    bytes32 internal constant SPENT_TAG = keccak256("Galeon/spent/1");
    bytes32 internal constant DELIVERED_TAG = keccak256("Galeon/delivered/1");

    bytes32 internal constant DOMAIN_TYPE = keccak256(
        "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
    );
    bytes32 internal constant REGISTER_TYPE = keccak256(
        "Register(bytes32 configId,address keystore,address owner,uint256 nullifyingKeyHash,uint256 authDigest,bytes32 viewingKey,uint256 nonce,uint256 deadline)"
    );
    bytes32 internal constant PUBLIC_RETURN_TYPE = keccak256(
        "PublicReturn(bytes32 configId,uint256 nullifier,uint256 fee,address feeRecipient,uint256 deadline)"
    );

    /// @dev Half the order of secp256k1. A signature has one valid form, with `s` at or below it.
    uint256 private constant HALF_ORDER =
        0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    // ---------------------------------------------------------------------------------------------
    // Contexts
    // ---------------------------------------------------------------------------------------------

    /// @notice The hash of a deposit. Its context is this value modulo the field size.
    /// @dev Words: tag, vault ID, then `DepositTerms` in its own order (funder, commitment, value,
    /// fee, fee recipient, deadline), then the hash of both envelopes.
    function depositHash(
        VaultId memory id,
        V.DepositTerms calldata terms,
        bytes calldata envelope,
        bytes calldata approvalsRecord
    ) internal pure returns (bytes32) {
        bytes32 deliveries = keccak256(
            abi.encode(DELIVERIES_TAG, keccak256(envelope), keccak256(approvalsRecord))
        );
        return keccak256(abi.encode(DEPOSIT_TAG, id, terms, deliveries));
    }

    /// @notice The hash of a withdrawal or payment. Its context is this value modulo the field size.
    /// @dev Words: tag, vault ID, then `WithdrawTerms` in its own order (shape, destination, amount
    /// out, fee, fee recipient, adapter, quote ID, deadline), then the hash of all envelopes.
    function withdrawalHash(
        VaultId memory id,
        V.WithdrawTerms calldata terms,
        bytes[] calldata envelopes
    ) internal pure returns (bytes32) {
        bytes32[] memory hashes = new bytes32[](envelopes.length);
        for (uint256 i; i < envelopes.length; i++) {
            hashes[i] = keccak256(envelopes[i]);
        }
        bytes32 deliveries = keccak256(abi.encodePacked(DELIVERIES_TAG, hashes));
        return keccak256(abi.encode(TRANSACT_TAG, id, terms, deliveries));
    }

    /// @notice The proof context of a hash. Zero is refused.
    function contextOf(bytes32 hash) internal pure returns (uint256 context) {
        context = uint256(hash) % FIELD_SIZE;
        if (context == 0) revert V.ZeroContext();
    }

    // ---------------------------------------------------------------------------------------------
    // Running hashes. Both start at zero.
    // ---------------------------------------------------------------------------------------------

    function nextSpent(bytes32 previous, uint256 nullifier) internal pure returns (bytes32) {
        return keccak256(abi.encode(SPENT_TAG, previous, nullifier));
    }

    function nextDelivered(
        bytes32 previous,
        uint256 leafIndex,
        uint256 commitment,
        bytes32 envelopeHash
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(DELIVERED_TAG, previous, leafIndex, commitment, envelopeHash));
    }

    // ---------------------------------------------------------------------------------------------
    // Signatures (EIP-712)
    // ---------------------------------------------------------------------------------------------

    struct Registration {
        address keystore;
        address owner;
        uint256 nullifyingKeyHash;
        uint256 authDigest;
        bytes32 viewingKey;
        uint256 nonce;
        uint256 deadline;
    }

    /// @notice What the owner signs to register keys.
    function registerDigest(VaultId memory id, Registration memory message)
        internal
        pure
        returns (bytes32)
    {
        return _digest(id, keccak256(abi.encode(REGISTER_TYPE, id.configId, message)));
    }

    /// @notice What the owner signs so that someone else can send a public return, or take a fee.
    function publicReturnDigest(
        VaultId memory id,
        uint256 nullifier,
        uint256 fee,
        address feeRecipient,
        uint256 deadline
    ) internal pure returns (bytes32) {
        return _digest(
            id,
            keccak256(
                abi.encode(PUBLIC_RETURN_TYPE, id.configId, nullifier, fee, feeRecipient, deadline)
            )
        );
    }

    /// @notice The EIP-712 domain of every signature for one vault.
    function domainOf(VaultId memory id) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(DOMAIN_TYPE, keccak256("Galeon"), keccak256("1"), id.chainId, id.vault)
        );
    }

    function _digest(VaultId memory id, bytes32 message) private pure returns (bytes32) {
        return keccak256(abi.encodePacked(hex"1901", domainOf(id), message));
    }

    /// @notice Reverts unless the 65 bytes r, s, v are `signer`'s signature of `digest`.
    /// @dev `v` is 27 or 28.
    function requireSigner(address signer, bytes32 digest, bytes calldata signature) internal pure {
        if (signature.length != 65) revert V.InvalidSignature();
        bytes32 r = bytes32(signature[0:32]);
        bytes32 s = bytes32(signature[32:64]);
        if (uint256(s) > HALF_ORDER) revert V.InvalidSignature();
        address recovered = ecrecover(digest, uint8(signature[64]), r, s);
        if (recovered == address(0) || recovered != signer) revert V.InvalidSignature();
    }
}
