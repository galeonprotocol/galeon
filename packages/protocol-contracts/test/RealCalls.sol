// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-031
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {VaultBase} from "./VaultBase.sol";

/// @notice Fifteen calls that belong together, twelve of them with a real proof. The prover's values and
/// the proofs come from `test/vectors/vault-proofs.json`. All other values are here.
abstract contract RealCalls is VaultBase {
    string constant FILE = "test/vectors/vault-proofs.json";
    uint256 constant DEADLINE = START + 1 days;
    uint256 constant GAS_LIMIT = 8_000_000; // the relay's example limit

    /// @dev The first eleven are the main line, one minute apart. The last four branch off it.
    enum Id {
        R1, // registers owner A
        R2, // registers owner B
        D1, // note 1: 100 to A, fee 0.01
        D2, // note 2: 50 to B
        AP1, // approves the labels of D1 and D2
        W1, // note 1: 30.5 out, 0.5 of it as fee. The rest is note 3
        W2, // note 3: private payment to B, as note 4
        W3, // note 2: all of it, without a fee
        D3, // note 6: 20 to A, never approved
        P1, // note 4 back to B, who sends it
        P2, // note 6 back to A, signed, fee 0.25
        W4, // note 2, made against the state root before W1
        W5, // note 1, the fee takes the whole amount
        P3, // note 1 back to A, made against the keystore root after R1
        D4 // reaches the cap exactly
    }

    uint256 constant LINE = 11;

    struct RegisterCall {
        Bindings.Registration message;
        bytes signature;
    }

    struct DepositCall {
        V.DepositTerms terms;
        bytes note;
        bytes record;
        bytes proof;
    }

    struct WithdrawCall {
        uint256 nullifier;
        uint256 commitment;
        V.ProofRoots roots;
        V.WithdrawTerms terms;
        bytes[] envelopes;
        bytes proof;
    }

    struct ReturnCall {
        uint256 nullifier;
        V.PublicReturnTerms terms;
        bytes signature;
        bytes proof;
    }

    // ---------------------------------------------------------------------------------------------
    // Values
    // ---------------------------------------------------------------------------------------------

    function key(Id id, string memory part) private pure returns (string memory) {
        string[15] memory names = [
            "R1",
            "R2",
            "D1",
            "D2",
            "AP1",
            "W1",
            "W2",
            "W3",
            "D3",
            "P1",
            "P2",
            "W4",
            "W5",
            "P3",
            "D4"
        ];
        return string.concat(".", names[uint256(id)], ".", part);
    }

    /// @dev External, so that the memory the file takes is freed after every read.
    function readBytes(string calldata path) external view returns (bytes memory) {
        return vm.parseJsonBytes(vm.readFile(FILE), path);
    }

    function signals(Id id) internal view returns (uint256[] memory) {
        return this.readNumbers(FILE, key(id, "signals"));
    }

    function proofOf(Id id) internal view returns (bytes memory) {
        return this.readBytes(key(id, "proof"));
    }

    function isRegister(Id id) internal pure returns (bool) {
        return id == Id.R1 || id == Id.R2;
    }

    function isDeposit(Id id) internal pure returns (bool) {
        return id == Id.D1 || id == Id.D2 || id == Id.D3 || id == Id.D4;
    }

    function isReturn(Id id) internal pure returns (bool) {
        return id == Id.P1 || id == Id.P2 || id == Id.P3;
    }

    function registerCall(Id id) internal view returns (RegisterCall memory c) {
        c.message = Bindings.Registration({
            keystore: VAULT,
            owner: id == Id.R1 ? OWNER_A : OWNER_B,
            nullifyingKeyHash: this.readNumber(FILE, key(id, "nullifyingKeyHash")),
            authDigest: this.readNumber(FILE, key(id, "authDigest")),
            // No proof depends on it. The vault only stores it.
            viewingKey: bytes32(filled(32, id == Id.R1 ? bytes1(0xaa) : bytes1(0xbb))),
            nonce: 0,
            deadline: DEADLINE
        });
        c.signature =
            signDigest(id == Id.R1 ? A : B, Bindings.registerDigest(vaultId(VAULT), c.message));
    }

    function depositCall(Id id) internal view returns (DepositCall memory c) {
        (uint256 value, bytes1 fill) = id == Id.D1
            ? (uint256(100e6), bytes1(0x11))
            : id == Id.D2
                ? (uint256(50e6), bytes1(0x12))
                : id == Id.D3 ? (uint256(20e6), bytes1(0x13)) : (CAP, bytes1(0x14));
        c.terms = V.DepositTerms({
            funder: FUNDER,
            commitment: signals(id)[0],
            value: value,
            fee: id == Id.D1 ? 10000 : 0,
            feeRecipient: id == Id.D1 ? FEE_RECIPIENT : address(0),
            deadline: DEADLINE
        });
        c.note = filled(314, fill);
        c.record = filled(314, fill ^ 0xb0);
        c.proof = proofOf(id);
    }

    function approvedRootOf() internal view returns (uint256) {
        return this.readNumber(FILE, key(Id.AP1, "root"));
    }

    function withdrawCall(Id id) internal view returns (WithdrawCall memory c) {
        uint256[] memory s = signals(id);
        c.nullifier = s[0];
        c.commitment = s[1];
        c.roots = V.ProofRoots(s[2], s[3], s[4]);
        c.terms.shape = 257;
        c.terms.deadline = DEADLINE;
        c.envelopes = new bytes[](1);
        c.proof = proofOf(id);
        bytes1 fill = 0x22;
        if (id != Id.W2) c.terms.destination = DESTINATION;
        if (id == Id.W1) (c.terms.amountOut, c.terms.fee, fill) = (30.5e6, 0.5e6, 0x21);
        if (id == Id.W3) (c.terms.amountOut, fill) = (50e6, 0x23);
        if (id == Id.W4) (c.terms.amountOut, fill) = (50e6, 0x24);
        if (id == Id.W5) (c.terms.amountOut, c.terms.fee, fill) = (30.5e6, 30.5e6, 0x25);
        if (c.terms.fee != 0) c.terms.feeRecipient = FEE_RECIPIENT;
        c.envelopes[0] = filled(314, fill);
    }

    function returnCall(Id id) internal view returns (ReturnCall memory c) {
        uint256[] memory s = signals(id);
        c.nullifier = s[0];
        c.terms.commitment = s[1];
        c.terms.keystoreRoot = s[2];
        c.terms.owner = id == Id.P1 ? OWNER_B : OWNER_A;
        c.terms.value = id == Id.P1 ? 69.5e6 : id == Id.P2 ? 20e6 : 100e6;
        c.terms.label = s[6];
        c.proof = proofOf(id);
        if (id != Id.P2) return c;
        c.terms.fee = 0.25e6;
        c.terms.feeRecipient = FEE_RECIPIENT;
        c.terms.deadline = DEADLINE;
        c.signature = signReturn(A, c);
    }

    function signReturn(uint32 account, ReturnCall memory c) internal view returns (bytes memory) {
        return signDigest(
            account,
            Bindings.publicReturnDigest(
                vaultId(VAULT), c.nullifier, c.terms.fee, c.terms.feeRecipient, c.terms.deadline
            )
        );
    }

    // ---------------------------------------------------------------------------------------------
    // Call data
    // ---------------------------------------------------------------------------------------------

    function encode(RegisterCall memory c) internal pure returns (bytes memory) {
        Bindings.Registration memory m = c.message;
        return abi.encodeCall(
            V.register,
            (
                m.owner,
                m.nullifyingKeyHash,
                m.authDigest,
                m.viewingKey,
                m.nonce,
                m.deadline,
                c.signature
            )
        );
    }

    function encode(DepositCall memory c) internal pure returns (bytes memory) {
        return abi.encodeCall(V.deposit, (c.terms, c.note, c.record, c.proof));
    }

    function encode(WithdrawCall memory c) internal pure returns (bytes memory) {
        return abi.encodeCall(
            V.withdraw, (c.nullifier, c.commitment, c.roots, c.terms, c.envelopes, c.proof)
        );
    }

    function encode(ReturnCall memory c) internal pure returns (bytes memory) {
        return abi.encodeCall(V.publicReturn, (c.nullifier, c.terms, c.signature, c.proof));
    }

    function dataOf(Id id) internal view returns (bytes memory) {
        if (isRegister(id)) return encode(registerCall(id));
        if (isDeposit(id)) return encode(depositCall(id));
        if (isReturn(id)) return encode(returnCall(id));
        if (id == Id.AP1) return abi.encodeCall(V.publishApprovals, (approvedRootOf(), 2));
        return encode(withdrawCall(id));
    }

    function senderOf(Id id) internal pure returns (address) {
        if (isDeposit(id)) return FUNDER;
        if (id == Id.AP1) return PUBLISHER;
        if (id == Id.P1) return OWNER_B;
        if (id == Id.P3) return OWNER_A;
        return STRANGER;
    }

    /// @dev When a call of the main line runs. The proofs depend on it, because the time of a deposit or
    /// withdrawal is in its state leaf.
    function timeOf(Id id) internal pure returns (uint256) {
        return START + 60 * (uint256(id) + 1);
    }

    // ---------------------------------------------------------------------------------------------
    // The same calls with one value changed. The vault must refuse every one of them.
    // ---------------------------------------------------------------------------------------------

    uint256 constant DEPOSIT_CHANGES = 8;
    uint256 constant WITHDRAW_CHANGES = 15;
    uint256 constant RETURN_CHANGES = 7; // of every return
    uint256 constant SIGNED_CHANGES = 11; // of one with a signature

    function change(DepositCall memory c, uint256 which) internal pure {
        if (which == 0) c.terms.commitment ^= 1;
        if (which == 1) c.terms.value += 1;
        if (which == 2) c.terms.fee += 1;
        if (which == 3) c.terms.feeRecipient = STRANGER;
        if (which == 4) c.terms.deadline += 1;
        if (which == 5) c.note[313] ^= 0x01;
        if (which == 6) c.record[0] ^= 0x01;
        if (which == 7) c.proof[127] ^= 0x01;
    }

    function change(WithdrawCall memory c, uint256 which) internal pure {
        if (which == 0) c.nullifier ^= 1;
        if (which == 1) c.commitment ^= 1;
        if (which == 2) c.terms.destination = STRANGER;
        if (which == 3) c.terms.amountOut += 1;
        if (which == 4) c.terms.fee += 1;
        if (which == 5) c.terms.feeRecipient = STRANGER;
        if (which == 6) c.terms.deadline += 1;
        if (which == 7) c.envelopes[0][0] ^= 0x01;
        if (which == 8) c.proof[127] ^= 0x01;
        // From here on a check before the proof refuses it.
        if (which == 9) c.roots.state ^= 1;
        if (which == 10) c.roots.keystore ^= 1;
        if (which == 11) c.roots.approved ^= 1;
        if (which == 12) c.terms.shape = 258;
        if (which == 13) c.terms.adapter = STRANGER;
        if (which == 14) c.terms.quoteId = bytes32(uint256(1));
    }

    function change(ReturnCall memory c, uint256 which) internal pure {
        if (which == 0) c.nullifier ^= 1;
        if (which == 1) c.terms.commitment ^= 1;
        if (which == 2) c.terms.keystoreRoot ^= 1;
        if (which == 3) c.terms.owner = STRANGER;
        if (which == 4) c.terms.value += 1;
        if (which == 5) c.terms.label ^= 1;
        if (which == 6) c.proof[127] ^= 0x01;
        // Only a signature covers these. Without one there is no fee, so they mean nothing.
        if (which == 7) c.terms.fee += 1;
        if (which == 8) c.terms.feeRecipient = STRANGER;
        if (which == 9) c.terms.deadline += 1;
        if (which == 10) c.signature[0] ^= 0x01;
    }
}
