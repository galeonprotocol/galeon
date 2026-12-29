// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-027
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {TestUsdc} from "./TestUsdc.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

/// @notice Every refusal of a withdrawal or private payment up to the proof. The real proofs here were
/// made for other values, so the vault refuses them.
contract WithdrawTest is VaultBase {
    uint256 constant NULLIFIER = 5;
    uint256 constant COMMITMENT = 99;

    VaultHarness target;

    // A call with only the proof wrong. Tests change one part.
    uint256 nullifier;
    uint256 commitment;
    V.ProofRoots roots;
    V.WithdrawTerms terms;
    bytes[] envelopes;
    bytes proof;

    function setUp() public override {
        super.setUp();
        target = newHarness();
        target.setRoot(V.Tree.State, 11);
        target.setRoot(V.Tree.Keystore, 12);
        target.setTotalOwed(100e6);
        usdc.mint(address(target), 100e6);
        publish(13, 1);
        reset();
    }

    function publish(uint256 root, uint256 size) internal {
        vm.prank(PUBLISHER);
        target.publishApprovals(root, size);
    }

    function reset() internal {
        nullifier = NULLIFIER;
        commitment = COMMITMENT;
        roots = V.ProofRoots({state: 11, keystore: 12, approved: 13});
        terms = V.WithdrawTerms({
            shape: 257,
            destination: DESTINATION,
            amountOut: 30e6,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT,
            adapter: address(0),
            quoteId: 0,
            deadline: START + 10 days
        });
        delete envelopes;
        envelopes.push(filled(314, 0x02));
        proof = realProof("withdrawal");
    }

    function makePrivate() internal {
        terms.amountOut = 0;
        terms.fee = 0;
        terms.destination = address(0);
        terms.feeRecipient = address(0);
    }

    function refuse(bytes memory error_) internal {
        bytes32 before = fingerprint(target);
        watch();
        expect(error_);
        target.withdraw(nullifier, commitment, roots, terms, envelopes, proof);
        nothingChanged();
        require(fingerprint(target) == before, "something changed");
        reset();
    }

    function refuse(bytes4 selector, uint256 value) internal {
        refuse(abi.encodeWithSelector(selector, value));
    }

    function refuse(bytes4 selector, address value) internal {
        refuse(abi.encodeWithSelector(selector, value));
    }

    /// @dev The call passes every check before the proof.
    function refuseOnlyTheProof() internal {
        refuse(abi.encodeWithSelector(V.InvalidProof.selector));
    }

    function testRefusesNumbersAtTheFieldSize() external {
        uint256[2] memory values = [FIELD_SIZE, type(uint256).max];
        // While something is approved, and while nothing is.
        for (uint256 round; round < 2; round++) {
            for (uint256 i; i < 2; i++) {
                uint256 value = values[i];
                bytes4 error_ = V.NotBelowFieldSize.selector;
                nullifier = value;
                refuse(error_, value);
                commitment = value;
                refuse(error_, value);
                roots.state = value;
                refuse(error_, value);
                roots.keystore = value;
                refuse(error_, value);
                roots.approved = value;
                refuse(error_, value);
                terms.shape = value;
                refuse(error_, value);
                terms.amountOut = value;
                refuse(error_, value);
                terms.fee = value;
                refuse(error_, value);
                terms.deadline = value;
                refuse(error_, value);
            }
            publish(0, 0);
        }
    }

    /// @dev Also before the final answer that the note is spent.
    function testFieldSizeOfARootComesBeforeSpent() external {
        target.setSpent(NULLIFIER);
        roots.state = FIELD_SIZE;
        refuse(V.NotBelowFieldSize.selector, FIELD_SIZE);
        roots.keystore = FIELD_SIZE;
        refuse(V.NotBelowFieldSize.selector, FIELD_SIZE);
        roots.approved = FIELD_SIZE;
        refuse(V.NotBelowFieldSize.selector, FIELD_SIZE);
    }

    function testRefusesLargeAmounts() external {
        uint256[2] memory values = [uint256(1 << 128), FIELD_SIZE - 1];
        for (uint256 i; i < 2; i++) {
            terms.amountOut = values[i];
            refuse(V.AmountTooLarge.selector, values[i]);
            terms.fee = values[i];
            refuse(V.AmountTooLarge.selector, values[i]);
        }
        terms.amountOut = (1 << 128) - 1;
        refuseOnlyTheProof();
    }

    function testRefusesOtherShapes() external {
        uint256[6] memory shapes = [uint256(0), 1, 256, 258, 513, 261];
        for (uint256 i; i < shapes.length; i++) {
            terms.shape = shapes[i];
            refuse(V.UnsupportedShape.selector, shapes[i]);
        }
    }

    function testRefusesAnAdapterOrQuote() external {
        terms.adapter = address(1);
        refuse(V.AdapterNotZero.selector, address(1));
        terms.quoteId = bytes32(uint256(1));
        refuse(V.QuoteIdNotZero.selector, 1);
        makePrivate();
        terms.adapter = address(1);
        refuse(V.AdapterNotZero.selector, address(1));
        makePrivate();
        terms.quoteId = bytes32(uint256(1));
        refuse(V.QuoteIdNotZero.selector, 1);
    }

    function testFeeLimit() external {
        terms.fee = 30e6 + 1;
        refuse(V.FeeTooHigh.selector, 30e6 + 1);
        // The fee may take the whole amount.
        terms.fee = 30e6;
        refuseOnlyTheProof();
    }

    function testRefusesAFeeWithoutARecipient() external {
        terms.feeRecipient = address(0);
        refuse(V.WrongFeeRecipient.selector, address(0));
        terms.feeRecipient = address(target);
        refuse(V.WrongFeeRecipient.selector, address(target));
        // Without a fee nobody is paid, so any recipient gets to the proof: none, someone, or the vault.
        address[3] memory recipients = [address(0), FEE_RECIPIENT, address(target)];
        for (uint256 i; i < 3; i++) {
            terms.fee = 0;
            terms.feeRecipient = recipients[i];
            refuseOnlyTheProof();
        }
    }

    /// @dev With the vault as recipient of a zero fee, a withdrawal passes every check before the proof, and
    /// paying the vault nothing doesn't call USDC. No test shows such a withdrawal accepted: its proof
    /// covers the fee recipient, and none of the real proofs was made with the vault there.
    function testTheVaultAsRecipientOfNoFee() external {
        terms.fee = 0;
        terms.feeRecipient = address(target);
        refuseOnlyTheProof();
        // A USDC that answers false to every transfer would make a call to it fail.
        usdc.setMode(TestUsdc.Mode.ReturnFalse, 0);
        target.pay(address(target), 0);
        eq(usdc.balanceOf(address(target)), 100e6, "vault");
        // A private payment has no fee recipient at all, so there the vault is refused.
        makePrivate();
        terms.feeRecipient = address(target);
        refuse(V.WrongFeeRecipient.selector, address(target));
    }

    function testRefusesOtherDestinations() external {
        terms.destination = address(0);
        refuse(V.WrongDestination.selector, address(0));
        terms.destination = address(target);
        refuse(V.WrongDestination.selector, address(target));
    }

    function testPrivatePaymentHasNoMoneyFields() external {
        makePrivate();
        refuseOnlyTheProof();
        makePrivate();
        terms.destination = DESTINATION;
        refuse(V.WrongDestination.selector, DESTINATION);
        makePrivate();
        terms.feeRecipient = FEE_RECIPIENT;
        refuse(V.WrongFeeRecipient.selector, FEE_RECIPIENT);
        makePrivate();
        terms.fee = 1;
        refuse(V.FeeTooHigh.selector, 1);
    }

    function testRefusesOtherEnvelopes() external {
        delete envelopes;
        refuse(V.WrongEnvelopeCount.selector, 0);
        envelopes.push(filled(314, 0x03));
        refuse(V.WrongEnvelopeCount.selector, 2);
        uint256[4] memory lengths = [uint256(0), 313, 315, 628];
        for (uint256 i; i < 4; i++) {
            envelopes[0] = filled(lengths[i], 0x02);
            refuse(V.WrongEnvelopeLength.selector, lengths[i]);
        }
    }

    function testRefusesSpentAndUsed() external {
        target.setSpent(NULLIFIER);
        refuse(V.NullifierAlreadySpent.selector, NULLIFIER);
        nullifier = 6;
        refuseOnlyTheProof();
        target.setIssued(COMMITMENT);
        nullifier = 6;
        refuse(V.CommitmentAlreadyUsed.selector, COMMITMENT);
        nullifier = 6;
        commitment = 98;
        refuseOnlyTheProof();
    }

    /// @dev A spent nullifier is the answer whatever else would need a new proof.
    function testSpentComesBeforeTimeAndRoots() external {
        target.setSpent(NULLIFIER);
        uint256[4] memory wrong = [uint256(0), 77, 0, 77];
        for (uint256 i; i < 4; i++) {
            if (i == 2) publish(0, 0); // from here on nothing is approved
            roots = V.ProofRoots({state: wrong[i], keystore: wrong[i], approved: wrong[i]});
            terms.deadline = START;
            refuse(V.NullifierAlreadySpent.selector, NULLIFIER);
        }
    }

    /// @dev A used commitment is final too.
    function testUsedComesBeforeTimeAndRoots() external {
        target.setIssued(COMMITMENT);
        roots.state = 77;
        terms.deadline = START;
        refuse(V.CommitmentAlreadyUsed.selector, COMMITMENT);
    }

    function testRefusesAtTheDeadline() external {
        uint256 deadline = terms.deadline;
        vm.warp(deadline - 1);
        refuseOnlyTheProof();
        vm.warp(deadline);
        refuse(V.DeadlinePassed.selector, deadline);
        vm.warp(deadline + 1);
        refuse(V.DeadlinePassed.selector, deadline);
    }

    function testRefusesInAFullTree() external {
        target.setSize(V.Tree.State, 2 ** 22 - 1);
        refuseOnlyTheProof();
        target.setSize(V.Tree.State, 2 ** 22);
        refuse(abi.encodeWithSelector(V.StateTreeFull.selector));
    }

    function testRefusesUnknownRoots() external {
        uint256[2] memory values = [uint256(0), 77];
        for (uint256 i; i < 2; i++) {
            roots.state = values[i];
            refuse(abi.encodeWithSelector(V.UnknownRoot.selector, V.Tree.State, values[i]));
            roots.keystore = values[i];
            refuse(abi.encodeWithSelector(V.UnknownRoot.selector, V.Tree.Keystore, values[i]));
            roots.approved = values[i];
            refuse(abi.encodeWithSelector(V.UnknownRoot.selector, V.Tree.Approved, values[i]));
        }
    }

    function testStateRootWindow() external {
        target.setRoot(V.Tree.State, 21);
        vm.warp(START + 30 minutes - 1);
        refuseOnlyTheProof();
        vm.warp(START + 30 minutes);
        refuse(abi.encodeWithSelector(V.StateRootExpired.selector, 11, START));
        roots.state = 21;
        refuseOnlyTheProof();
    }

    function testEveryPastKeystoreRoot() external {
        target.setRoot(V.Tree.Keystore, 22);
        vm.warp(START + 9 days);
        refuseOnlyTheProof();
        roots.keystore = 22;
        refuseOnlyTheProof();
    }

    function testOnlyTheCurrentApprovedRoot() external {
        publish(23, 2);
        refuse(V.ApprovedRootReplaced.selector, 13);
        roots.approved = 23;
        refuseOnlyTheProof();
        publish(0, 0);
        uint256[4] memory values = [uint256(0), 13, 23, 77];
        for (uint256 i; i < 4; i++) {
            roots.approved = values[i];
            refuse(abi.encodeWithSelector(V.NothingApproved.selector));
        }
    }

    function testRefusesOtherProofs() external {
        refuseOnlyTheProof();
        proof = realProof("deposit");
        refuseOnlyTheProof();
        proof = realProof("publicReturn");
        refuseOnlyTheProof();
        proof[40] ^= 0x01;
        refuseOnlyTheProof();
        proof = new bytes(512);
        refuseOnlyTheProof();
        uint256[4] memory lengths = [uint256(0), 511, 513, 1024];
        for (uint256 i; i < 4; i++) {
            proof = filled(lengths[i], 0x07);
            refuseOnlyTheProof();
        }
    }

    /// @dev The real proof with every signal that a caller can choose. The token out and the context
    /// are the vault's.
    function testRefusesTheRealProofOfAnotherVault() external {
        uint256 state =
            42037188663635060109660155299839867893273528651545649964278167295439845987171;
        uint256 keys = 34557645691647207736429295331141984357733726309771048199960506165385154466827;
        uint256 labels =
            22804650634076083177907614173115235290065065878358097102697305256179055645555;
        target.setRoot(V.Tree.State, state);
        target.setRoot(V.Tree.Keystore, keys);
        publish(labels, 1);
        nullifier = 37857479309385432897342321769575378139663272697788400435072897394209072953674;
        commitment = 48478047651634486759985591706276507405682640471813327505887780214534506503316;
        roots = V.ProofRoots({state: state, keystore: keys, approved: labels});
        terms.amountOut = 4;
        terms.fee = 0;
        refuseOnlyTheProof();
    }

    function testRefusesInsideAnotherOperation() external {
        bytes memory answer = target.callInside(
            abi.encodeCall(target.withdraw, (nullifier, commitment, roots, terms, envelopes, proof))
        );
        require(bytes4(answer) == GaleonVault.ReentrantCall.selector, "ran inside");
    }
}
