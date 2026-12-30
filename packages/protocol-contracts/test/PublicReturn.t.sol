// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-028
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

/// @notice Every refusal of a public return up to the proof. The real proofs here were made for other
/// values, so the vault refuses them.
contract PublicReturnTest is VaultBase {
    uint256 constant NULLIFIER = 5;
    uint256 constant COMMITMENT = 99;

    VaultHarness target;

    // A call with only the proof wrong. Tests change one part.
    uint256 nullifier;
    V.PublicReturnTerms terms;
    bytes proof;

    function setUp() public override {
        super.setUp();
        target = newHarness();
        target.setRoot(V.Tree.Keystore, 12);
        target.setIssued(COMMITMENT);
        target.setTotalOwed(100e6);
        usdc.mint(address(target), 100e6);
        reset();
    }

    function reset() internal {
        nullifier = NULLIFIER;
        terms = V.PublicReturnTerms({
            commitment: COMMITMENT,
            keystoreRoot: 12,
            owner: OWNER_A,
            value: 75e6,
            label: 88,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT,
            deadline: START + 1 hours
        });
        proof = realProof("publicReturn");
    }

    function signature(uint32 account) internal view returns (bytes memory) {
        return signDigest(
            account,
            Bindings.publicReturnDigest(
                vaultId(address(target)), nullifier, terms.fee, terms.feeRecipient, terms.deadline
            )
        );
    }

    function send(address caller, bytes memory signed, bytes memory error_) internal {
        bytes32 before = fingerprint(target);
        watch();
        vm.prank(caller);
        expect(error_);
        target.publicReturn(nullifier, terms, signed, proof);
        nothingChanged();
        require(fingerprint(target) == before, "something changed");
        reset();
    }

    /// @dev Signed by the owner and sent by someone else, so only the thing under test is wrong.
    function refuse(bytes memory error_) internal {
        send(STRANGER, signature(A), error_);
    }

    function refuse(bytes4 selector, uint256 value) internal {
        refuse(abi.encodeWithSelector(selector, value));
    }

    function invalidProof() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(V.InvalidProof.selector);
    }

    function testRefusesNumbersAtTheFieldSize() external {
        uint256[2] memory values = [FIELD_SIZE, type(uint256).max];
        for (uint256 i; i < 2; i++) {
            uint256 value = values[i];
            bytes4 error_ = V.NotBelowFieldSize.selector;
            nullifier = value;
            refuse(error_, value);
            terms.commitment = value;
            refuse(error_, value);
            terms.keystoreRoot = value;
            refuse(error_, value);
            terms.value = value;
            refuse(error_, value);
            terms.label = value;
            refuse(error_, value);
            terms.fee = value;
            refuse(error_, value);
            terms.deadline = value;
            refuse(error_, value);
            // The deadline is a number like the others without a signature too.
            terms.fee = 0;
            terms.deadline = value;
            send(OWNER_A, "", abi.encodeWithSelector(error_, value));
        }
    }

    /// @dev Also before the final answer that the note is spent.
    function testFieldSizeOfTheRootComesBeforeSpent() external {
        target.setSpent(NULLIFIER);
        terms.keystoreRoot = FIELD_SIZE;
        refuse(V.NotBelowFieldSize.selector, FIELD_SIZE);
    }

    function testRefusesLargeAmounts() external {
        uint256[2] memory values = [uint256(1 << 128), FIELD_SIZE - 1];
        for (uint256 i; i < 2; i++) {
            terms.value = values[i];
            refuse(V.AmountTooLarge.selector, values[i]);
            terms.fee = values[i];
            refuse(V.AmountTooLarge.selector, values[i]);
        }
        terms.value = (1 << 128) - 1;
        refuse(invalidProof());
    }

    function testValueAndFee() external {
        terms.value = 0;
        terms.fee = 0;
        refuse(abi.encodeWithSelector(V.ZeroValue.selector));
        // The fee is below the value, so the owner always gets something.
        terms.fee = 75e6;
        refuse(V.FeeTooHigh.selector, 75e6);
        terms.fee = 75e6 + 1;
        refuse(V.FeeTooHigh.selector, 75e6 + 1);
        terms.fee = 75e6 - 1;
        refuse(invalidProof());
    }

    function testRefusesAFeeWithoutARecipient() external {
        terms.feeRecipient = address(0);
        refuse(abi.encodeWithSelector(V.WrongFeeRecipient.selector, address(0)));
        terms.feeRecipient = address(target);
        refuse(abi.encodeWithSelector(V.WrongFeeRecipient.selector, address(target)));
        terms.fee = 0;
        terms.feeRecipient = address(0);
        refuse(invalidProof());
    }

    function testRefusesSpentAndNotIssued() external {
        terms.commitment = 98;
        refuse(V.CommitmentNotIssued.selector, 98);
        target.setSpent(NULLIFIER);
        refuse(V.NullifierAlreadySpent.selector, NULLIFIER);
        // Before the root and the deadline.
        terms.keystoreRoot = 77;
        terms.deadline = START;
        refuse(V.NullifierAlreadySpent.selector, NULLIFIER);
        nullifier = 6;
        refuse(invalidProof());
    }

    function testKeystoreRoots() external {
        uint256[2] memory values = [uint256(0), 77];
        for (uint256 i; i < 2; i++) {
            terms.keystoreRoot = values[i];
            refuse(abi.encodeWithSelector(V.UnknownRoot.selector, V.Tree.Keystore, values[i]));
        }
        // Every past root works.
        target.setRoot(V.Tree.Keystore, 22);
        vm.warp(START + 9 days);
        terms.deadline = START + 10 days;
        refuse(invalidProof());
    }

    /// @dev The nullifier, then the commitment, then the deadline and signature. Each call has every later
    /// one of these wrong too, so only this order gives these errors.
    function testTheOrderBeforeTheRoot() external {
        target.setSpent(NULLIFIER);
        terms.commitment = 98;
        terms.deadline = START;
        send(
            STRANGER,
            signature(B),
            abi.encodeWithSelector(V.NullifierAlreadySpent.selector, NULLIFIER)
        );
        nullifier = 6;
        terms.commitment = 98;
        terms.deadline = START;
        send(STRANGER, signature(B), abi.encodeWithSelector(V.CommitmentNotIssued.selector, 98));
        nullifier = 6;
        terms.deadline = START;
        send(STRANGER, signature(B), abi.encodeWithSelector(V.DeadlinePassed.selector, START));
    }

    /// @dev The caller, deadline and signature come before the keystore root, as `IGaleonVault` says.
    function testTheSignatureComesBeforeTheRoot() external {
        terms.keystoreRoot = 77;
        send(STRANGER, signature(B), abi.encodeWithSelector(V.InvalidSignature.selector));
        terms.keystoreRoot = 77;
        send(STRANGER, "", abi.encodeWithSelector(V.CallerNotOwner.selector, STRANGER));
        terms.keystoreRoot = 77;
        send(OWNER_A, "", abi.encodeWithSelector(V.FeeNotSigned.selector, 10000));
        terms.keystoreRoot = 77;
        terms.deadline = START;
        refuse(V.DeadlinePassed.selector, START);
        // With the right signature, only the root is wrong.
        terms.keystoreRoot = 77;
        refuse(abi.encodeWithSelector(V.UnknownRoot.selector, V.Tree.Keystore, 77));
    }

    /// @dev Nothing approved and a full state tree don't matter here.
    function testNeedsNoApprovalAndNoPlace() external {
        target.setSize(V.Tree.State, 2 ** 22);
        eq(target.summary().approved.root, 0, "approved");
        refuse(invalidProof());
    }

    function testWithoutASignature() external {
        terms.fee = 0;
        send(STRANGER, "", abi.encodeWithSelector(V.CallerNotOwner.selector, STRANGER));
        send(OWNER_A, "", abi.encodeWithSelector(V.FeeNotSigned.selector, 10000));
        terms.fee = 0;
        send(OWNER_A, "", invalidProof());
        // There is no deadline.
        vm.warp(START + 365 days);
        terms.fee = 0;
        send(OWNER_A, "", invalidProof());
        terms.fee = 0;
        terms.deadline = 0;
        send(OWNER_A, "", invalidProof());
    }

    function testDeadlineOfASignature() external {
        uint256 deadline = terms.deadline;
        vm.warp(deadline - 1);
        refuse(invalidProof());
        bytes memory error_ = abi.encodeWithSelector(V.DeadlinePassed.selector, deadline);
        vm.warp(deadline);
        refuse(error_);
        // Also when the owner sends it.
        send(OWNER_A, signature(A), error_);
        vm.warp(deadline + 1);
        refuse(error_);
    }

    function testRefusesOtherSignatures() external {
        bytes memory error_ = abi.encodeWithSelector(V.InvalidSignature.selector);
        bytes memory real = signature(A);
        send(STRANGER, signature(B), error_);
        send(STRANGER, bytes.concat(real, hex"00"), error_);
        send(STRANGER, hex"00", error_);
        // With a signature it counts, even if the owner sends the call.
        send(OWNER_A, signature(B), error_);

        // Each signed field.
        nullifier = 6;
        send(STRANGER, real, error_);
        terms.fee = 10001;
        send(STRANGER, real, error_);
        terms.feeRecipient = STRANGER;
        send(STRANGER, real, error_);
        terms.deadline += 1;
        send(STRANGER, real, error_);
        terms.owner = OWNER_B;
        send(STRANGER, real, error_);
        terms.owner = address(0);
        send(STRANGER, new bytes(65), error_);

        // Another vault, and another chain under the same vault.
        bytes32 digest = Bindings.publicReturnDigest(
            vaultId(VAULT), nullifier, terms.fee, terms.feeRecipient, terms.deadline
        );
        send(STRANGER, signDigest(A, digest), error_);
        vm.chainId(1);
        send(STRANGER, real, error_);
        vm.chainId(CHAIN);
        send(STRANGER, real, invalidProof());
        send(OWNER_A, real, invalidProof());
    }

    function testRefusesOtherProofs() external {
        proof = realProof("deposit");
        refuse(invalidProof());
        proof = realProof("withdrawal");
        refuse(invalidProof());
        proof[200] ^= 0x01;
        refuse(invalidProof());
        proof = new bytes(512);
        refuse(invalidProof());
        uint256[4] memory lengths = [uint256(0), 511, 513, 1024];
        for (uint256 i; i < 4; i++) {
            proof = filled(lengths[i], 0x07);
            refuse(invalidProof());
        }
    }

    function testRefusesInsideAnotherOperation() external {
        bytes memory answer = target.callInside(
            abi.encodeCall(target.publicReturn, (nullifier, terms, signature(A), proof))
        );
        require(bytes4(answer) == GaleonVault.ReentrantCall.selector, "ran inside");
    }
}
