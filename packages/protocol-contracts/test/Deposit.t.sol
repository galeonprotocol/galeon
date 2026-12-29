// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-025
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

/// @notice Every refusal of a deposit up to the proof, and approvals. The real proofs here were made for
/// other values, so the vault refuses them.
contract DepositTest is VaultBase {
    // A call with only the proof wrong. Tests change one part.
    V.DepositTerms terms;
    bytes note;
    bytes record;
    bytes proof;
    GaleonVault target;

    function setUp() public override {
        super.setUp();
        target = vault;
        reset();
        usdc.mint(FUNDER, 1_000_000e6);
        vm.prank(FUNDER);
        usdc.approve(VAULT, type(uint256).max);
    }

    function reset() internal {
        terms = V.DepositTerms({
            funder: FUNDER,
            commitment: 123,
            value: 75e6,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT,
            deadline: START + 1 hours
        });
        note = filled(314, 0x02);
        record = filled(314, 0xa5);
        proof = realProof("deposit");
    }

    function refuseFrom(address caller, bytes memory error_) internal {
        bytes32 before = fingerprint(target);
        uint256 balance = usdc.balanceOf(FUNDER);
        watch();
        vm.prank(caller);
        expect(error_);
        target.deposit(terms, note, record, proof);
        nothingChanged();
        require(fingerprint(target) == before, "something changed");
        eq(usdc.balanceOf(FUNDER), balance, "funder");
        reset();
    }

    function refuse(bytes memory error_) internal {
        refuseFrom(FUNDER, error_);
    }

    function invalidProof() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(V.InvalidProof.selector);
    }

    function testRefusesNumbersAtTheFieldSize() external {
        uint256[2] memory values = [FIELD_SIZE, type(uint256).max];
        for (uint256 i; i < 2; i++) {
            bytes memory error_ = abi.encodeWithSelector(V.NotBelowFieldSize.selector, values[i]);
            terms.commitment = values[i];
            refuse(error_);
            terms.value = values[i];
            refuse(error_);
            terms.fee = values[i];
            refuse(error_);
            terms.deadline = values[i];
            refuse(error_);
        }
        // Before the amount check of another number.
        terms.value = 1 << 128;
        terms.deadline = FIELD_SIZE;
        refuse(abi.encodeWithSelector(V.NotBelowFieldSize.selector, FIELD_SIZE));
    }

    function testRefusesLargeAmounts() external {
        uint256[2] memory values = [uint256(1 << 128), FIELD_SIZE - 1];
        for (uint256 i; i < 2; i++) {
            bytes memory error_ = abi.encodeWithSelector(V.AmountTooLarge.selector, values[i]);
            terms.value = values[i];
            refuse(error_);
            terms.fee = values[i];
            refuse(error_);
        }
        // The largest amount gets to the next checks.
        terms.value = (1 << 128) - 1;
        refuse(abi.encodeWithSelector(V.DepositTooLarge.selector, (1 << 128) - 1, CAP));
        terms.fee = (1 << 128) - 1;
        refuse(invalidProof());
    }

    function testRefusesZeroValue() external {
        terms.value = 0;
        refuse(abi.encodeWithSelector(V.ZeroValue.selector));
    }

    function testRefusesAFeeWithoutARecipient() external {
        terms.feeRecipient = address(0);
        refuse(abi.encodeWithSelector(V.WrongFeeRecipient.selector, address(0)));
        terms.feeRecipient = VAULT;
        refuse(abi.encodeWithSelector(V.WrongFeeRecipient.selector, VAULT));
        // Without a fee nobody is paid, so any recipient gets to the proof: none, someone, or the vault.
        address[3] memory recipients = [address(0), FEE_RECIPIENT, VAULT];
        for (uint256 i; i < 3; i++) {
            terms.fee = 0;
            terms.feeRecipient = recipients[i];
            refuse(invalidProof());
        }
    }

    function testRefusesOtherEnvelopeLengths() external {
        uint256[4] memory lengths = [uint256(0), 313, 315, 628];
        for (uint256 i; i < 4; i++) {
            bytes memory error_ = abi.encodeWithSelector(V.WrongEnvelopeLength.selector, lengths[i]);
            note = filled(lengths[i], 0x02);
            refuse(error_);
            record = filled(lengths[i], 0xa5);
            refuse(error_);
        }
    }

    function testRefusesAnotherCaller() external {
        refuseFrom(STRANGER, abi.encodeWithSelector(V.CallerNotFunder.selector, STRANGER));
        terms.funder = STRANGER;
        refuse(abi.encodeWithSelector(V.CallerNotFunder.selector, FUNDER));
    }

    function testRefusesAtTheDeadline() external {
        bytes memory error_ = abi.encodeWithSelector(V.DeadlinePassed.selector, terms.deadline);
        vm.warp(terms.deadline - 1);
        refuse(invalidProof());
        vm.warp(terms.deadline);
        refuse(error_);
        vm.warp(terms.deadline + 1);
        refuse(error_);
    }

    /// @dev These need records or counters that the harness sets.
    function testRefusesUsedCommitmentsAndLimits() external {
        VaultHarness harness = newHarness();
        target = harness;
        vm.prank(FUNDER);
        usdc.approve(address(harness), type(uint256).max);

        harness.setIssued(123);
        refuse(abi.encodeWithSelector(V.CommitmentAlreadyUsed.selector, 123));
        // Final, so it comes before the deadline.
        terms.deadline = START;
        refuse(abi.encodeWithSelector(V.CommitmentAlreadyUsed.selector, 123));
        // No limit applies to the others, so only the proof is wrong.
        terms.commitment = 124;
        refuse(invalidProof());

        terms.commitment = 124;
        terms.value = CAP;
        refuse(invalidProof());
        terms.commitment = 124;
        terms.value = CAP + 1;
        refuse(abi.encodeWithSelector(V.DepositTooLarge.selector, CAP + 1, CAP));
        vm.prank(SETTINGS_ADMIN);
        harness.setCap(CAP - 1);
        terms.commitment = 124;
        terms.value = CAP;
        refuse(abi.encodeWithSelector(V.CapExceeded.selector, CAP, CAP - 1));
        vm.prank(SETTINGS_ADMIN);
        harness.setCap(CAP);
        harness.setTotalOwed(CAP - 75e6);
        terms.commitment = 124;
        refuse(invalidProof());
        harness.setTotalOwed(CAP - 75e6 + 1);
        terms.commitment = 124;
        refuse(abi.encodeWithSelector(V.CapExceeded.selector, 75e6, 75e6 - 1));
        harness.setTotalOwed(CAP);
        terms.commitment = 124;
        refuse(abi.encodeWithSelector(V.CapExceeded.selector, 75e6, 0));
        harness.setTotalOwed(0);

        harness.setDepositCount(2 ** 18 - 1);
        terms.commitment = 124;
        refuse(invalidProof());
        harness.setDepositCount(2 ** 18);
        terms.commitment = 124;
        refuse(abi.encodeWithSelector(V.ApprovalPlacesFull.selector));
        harness.setDepositCount(0);

        harness.setSize(V.Tree.State, 2 ** 22 - 1);
        terms.commitment = 124;
        refuse(invalidProof());
        harness.setSize(V.Tree.State, 2 ** 22);
        terms.commitment = 124;
        refuse(abi.encodeWithSelector(V.StateTreeFull.selector));
    }

    function testRefusesOtherProofs() external {
        refuse(invalidProof());
        proof = realProof("withdrawal");
        refuse(invalidProof());
        proof = realProof("publicReturn");
        refuse(invalidProof());
        proof[100] ^= 0x01;
        refuse(invalidProof());
        proof = new bytes(512);
        refuse(invalidProof());

        // The real proof with its own commitment and value. The token and the context are the vault's.
        terms.commitment =
        26601078950383714791373540311341928385300009432882581380407172397472683400490;
        terms.value = 7;
        refuse(invalidProof());
    }

    function testRefusesOtherProofLengths() external {
        uint256[4] memory lengths = [uint256(0), 511, 513, 1024];
        for (uint256 i; i < 4; i++) {
            proof = filled(lengths[i], 0x07);
            refuse(invalidProof());
        }
    }

    function testRefusesInsideAnotherOperation() external {
        VaultHarness harness = newHarness();
        bytes memory answer =
            harness.callInside(abi.encodeCall(harness.deposit, (terms, note, record, proof)));
        require(bytes4(answer) == GaleonVault.ReentrantCall.selector, "deposit");
        answer = harness.callInside(abi.encodeCall(harness.publishApprovals, (11, 1)));
        require(bytes4(answer) == GaleonVault.ReentrantCall.selector, "publishApprovals");
    }
}

contract ApprovalsTest is VaultBase {
    function publish(uint256 root, uint256 size) internal {
        vm.prank(PUBLISHER);
        vault.publishApprovals(root, size);
    }

    function refuse(uint256 root, uint256 size, bytes memory error_) internal {
        bytes32 before = fingerprint(vault);
        watch();
        vm.prank(PUBLISHER);
        expect(error_);
        vault.publishApprovals(root, size);
        nothingChanged();
        require(fingerprint(vault) == before, "something changed");
    }

    function testPublish() external {
        vm.expectEmit(VAULT);
        emit V.RootPublished(V.Tree.Approved, 11, 1, START);
        publish(11, 1);
        V.Summary memory summary = vault.summary();
        eq(summary.approved.root, 11, "root");
        eq(summary.approved.size, 1, "size");
        require(vault.rootRecord(V.Tree.Approved, 11).known, "known");

        vm.warp(START + 5);
        publish(22, 2 ** 18);
        eq(vault.rootRecord(V.Tree.Approved, 11).retiredAt, START + 5, "retired");

        vm.expectEmit(VAULT);
        emit V.RootPublished(V.Tree.Approved, 0, 0, START + 5);
        publish(0, 0);
        summary = vault.summary();
        eq(summary.approved.root + summary.approved.size, 0, "nothing approved");
    }

    function testRefusesOtherCallers() external {
        address[6] memory callers =
            [DEPLOYER, OWNER_A, STRANGER, address(0), SETTINGS_ADMIN, UPGRADE_ADMIN];
        for (uint256 i; i < 6; i++) {
            watch();
            vm.prank(callers[i]);
            expect(abi.encodeWithSelector(V.CallerNotPublisher.selector, callers[i]));
            vault.publishApprovals(11, 1);
            nothingChanged();
        }
    }

    function testRefusesOtherValues() external {
        publish(11, 1);
        refuse(FIELD_SIZE, 1, abi.encodeWithSelector(V.NotBelowFieldSize.selector, FIELD_SIZE));
        refuse(22, FIELD_SIZE, abi.encodeWithSelector(V.NotBelowFieldSize.selector, FIELD_SIZE));
        refuse(22, 0, abi.encodeWithSelector(V.ApprovedRootSizeMismatch.selector, 22, 0));
        refuse(0, 2, abi.encodeWithSelector(V.ApprovedRootSizeMismatch.selector, 0, 2));
        refuse(22, 2 ** 18 + 1, abi.encodeWithSelector(V.TooManyApprovals.selector, 2 ** 18 + 1));
    }
}
