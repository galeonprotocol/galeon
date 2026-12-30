// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-049
pragma solidity 0.8.39;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {Bindings} from "../src/Bindings.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {RealCalls} from "./RealCalls.sol";
import {TestUsdc} from "./TestUsdc.sol";
import {VaultHarness} from "./VaultBase.sol";

/// @notice Vaults with other settings than the usual test vault. They fail if the vault ignores one of its
/// settings and uses the usual value. A real proof is tied to the vault's address, so for calls with one,
/// the other vault takes the place of the usual one, with only one setting changed.
contract OtherSettingsTest is RealCalls {
    bytes32 constant OTHER_CONFIG = keccak256("another configuration file");
    uint256 constant OTHER_CAP = 100e6; // the value of D1
    uint256 constant OTHER_MAX_DEPOSIT = 50e6; // the value of D2
    uint256 constant OTHER_MAX = 200e6;
    uint256 constant OTHER_BLOCK = 777;

    TestUsdc otherUsdc;
    uint256 beforeVault;

    /// @dev Remembers the chain without the vault, so that another one can get its address.
    function newVault() internal override returns (GaleonVault created) {
        uint256 start = vm.snapshotState();
        created = super.newVault();
        beforeVault = start;
    }

    // ---------------------------------------------------------------------------------------------
    // A second vault with every setting changed, at its own address
    // ---------------------------------------------------------------------------------------------

    function second() internal returns (VaultHarness) {
        otherUsdc = new TestUsdc();
        fixedValues.token = address(otherUsdc);
        fixedValues.settingsMax = OTHER_MAX;
        fixedValues.version = 2;
        fixedValues.configId = OTHER_CONFIG;
        firstSettings.cap = OTHER_CAP;
        firstSettings.maxDeposit = OTHER_MAX_DEPOSIT;
        firstSettings.approvalsPublisher = STRANGER;
        firstSettings.approvalsEncryptionKey = bytes32(uint256(9));
        firstSettings.settingsAdmin = DESTINATION;
        vm.roll(OTHER_BLOCK);
        return newHarness();
    }

    function testReads() external {
        eq(vault.deploymentBlock(), 1, "usual block");
        VaultHarness other = second();
        vm.roll(OTHER_BLOCK + 5);
        require(other.token() == address(otherUsdc) && address(otherUsdc) != USDC, "token");
        eq(other.cap(), OTHER_CAP, "cap");
        eq(other.maxDeposit(), OTHER_MAX_DEPOSIT, "largest deposit");
        eq(other.settingsMax(), OTHER_MAX, "maximum");
        require(other.settingsAdmin() == DESTINATION, "settings admin");
        eq(other.version(), 2, "version");
        require(other.configId() == OTHER_CONFIG, "configId");
        require(other.approvalsPublisher() == STRANGER, "publisher");
        eq(uint256(other.approvalsEncryptionKey()), 9, "encryption key");
        eq(other.deploymentBlock(), OTHER_BLOCK, "block");
        // The usual vault keeps its own.
        eq(vault.cap(), CAP, "usual cap");
        eq(vault.deploymentBlock(), 1, "usual block later");
    }

    function testPublisher() external {
        VaultHarness other = second();
        vm.prank(PUBLISHER);
        expect(abi.encodeWithSelector(V.CallerNotPublisher.selector, PUBLISHER));
        other.publishApprovals(11, 1);
        vm.prank(STRANGER);
        other.publishApprovals(11, 1);
        eq(other.summary().approved.root, 11, "root");
    }

    function testConfigIdInARegistration() external {
        VaultHarness other = second();
        Bindings.Registration memory m = registerCall(Id.R1).message;
        m.keystore = address(other);
        Bindings.VaultId memory id = vaultId(address(other)); // with the usual configId
        RegisterCall memory c = RegisterCall(m, signDigest(A, Bindings.registerDigest(id, m)));
        (bool accepted, bytes memory answer) = address(other).call(encode(c));
        same(accepted, answer, abi.encodeWithSelector(V.InvalidSignature.selector));
        id.configId = OTHER_CONFIG;
        c.signature = signDigest(A, Bindings.registerDigest(id, m));
        (accepted,) = address(other).call(encode(c));
        require(accepted && other.ownerRecord(OWNER_A).registered, "refused");
    }

    function testTokenOfTransfers() external {
        VaultHarness other = second();
        otherUsdc.mint(FUNDER, 10e6);
        usdc.mint(FUNDER, 10e6);
        vm.startPrank(FUNDER);
        otherUsdc.approve(address(other), 10e6);
        usdc.approve(address(other), 10e6);
        vm.stopPrank();
        other.pull(FUNDER, 10e6);
        other.pay(DESTINATION, 4e6);
        eq(otherUsdc.balanceOf(address(other)), 6e6, "vault");
        eq(otherUsdc.balanceOf(DESTINATION), 4e6, "destination");
        eq(usdc.balanceOf(FUNDER), 10e6, "the usual token stays");
    }

    // ---------------------------------------------------------------------------------------------
    // Another vault in the place of the usual one, with one setting changed and real proofs
    // ---------------------------------------------------------------------------------------------

    /// @dev Goes back to before the usual vault. The caller changes a setting, then calls `place`.
    function removeVault() internal {
        vm.revertToState(beforeVault);
        otherUsdc = new TestUsdc();
    }

    /// @dev With what the calls below need: roots, money, and an allowance of both tokens.
    function place() internal returns (VaultHarness placed) {
        address code = address(new VaultHarness(fixedValues));
        bytes memory start = startCall();
        vm.prank(DEPLOYER);
        placed = VaultHarness(address(new ERC1967Proxy(code, start)));
        require(address(placed) == VAULT, "address");
        TestUsdc[2] memory tokens = [usdc, otherUsdc];
        for (uint256 i; i < 2; i++) {
            tokens[i].mint(FUNDER, 1000e6);
            tokens[i].mint(VAULT, 1000e6);
            vm.prank(FUNDER);
            tokens[i].approve(VAULT, type(uint256).max);
        }
        WithdrawCall memory w = withdrawCall(Id.W1);
        placed.setRoot(V.Tree.State, w.roots.state);
        placed.setRoot(V.Tree.Keystore, returnCall(Id.P3).terms.keystoreRoot);
        placed.setRoot(V.Tree.Keystore, w.roots.keystore);
        vm.prank(firstSettings.approvalsPublisher);
        placed.publishApprovals(w.roots.approved, 2);
    }

    /// @dev Tries one call on its own. No error means that it must work.
    function tryAlone(VaultHarness placed, address sender, bytes memory data, bytes memory error_)
        internal
    {
        uint256 start = vm.snapshotState();
        bytes4 selector = bytes4(data);
        if (selector == V.publicReturn.selector) {
            placed.setIssued(returnCall(Id.P2).terms.commitment);
            placed.setIssued(returnCall(Id.P3).terms.commitment);
        }
        if (selector != V.deposit.selector) placed.setTotalOwed(1000e6);
        vm.prank(sender);
        (bool accepted, bytes memory answer) = VAULT.call(data);
        same(accepted, answer, error_);
        vm.revertToState(start);
    }

    function tryAlone(VaultHarness placed, Id id, bytes memory error_) internal {
        tryAlone(placed, senderOf(id), dataOf(id), error_);
    }

    function same(bool accepted, bytes memory answer, bytes memory error_) internal pure {
        require(accepted == (error_.length == 0), accepted ? "accepted" : "refused");
        if (!accepted) require(keccak256(answer) == keccak256(error_), "another error");
    }

    /// @dev With the usual settings every call works, so below only the changed setting is wrong.
    function testTheUsualSettings() external {
        removeVault();
        VaultHarness placed = place();
        Id[5] memory ids = [Id.D1, Id.D2, Id.W1, Id.P2, Id.P3];
        for (uint256 i; i < 5; i++) {
            tryAlone(placed, ids[i], "");
        }
    }

    function testConfigIdWithRealProofs() external {
        removeVault();
        fixedValues.configId = OTHER_CONFIG;
        VaultHarness placed = place();
        tryAlone(placed, Id.D1, abi.encodeWithSelector(V.InvalidProof.selector));
        tryAlone(placed, Id.W1, abi.encodeWithSelector(V.InvalidProof.selector));
        tryAlone(placed, Id.P2, abi.encodeWithSelector(V.InvalidSignature.selector));
        // The proof of a public return doesn't cover configId, only the signature does.
        ReturnCall memory c = returnCall(Id.P2);
        Bindings.VaultId memory id = Bindings.VaultId(CHAIN, VAULT, OTHER_CONFIG);
        c.signature = signDigest(
            A,
            Bindings.publicReturnDigest(
                id, c.nullifier, c.terms.fee, c.terms.feeRecipient, c.terms.deadline
            )
        );
        tryAlone(placed, STRANGER, encode(c), "");
        tryAlone(placed, Id.P3, "");
    }

    function testTokenWithRealProofs() external {
        removeVault();
        fixedValues.token = address(otherUsdc);
        VaultHarness placed = place();
        Id[4] memory ids = [Id.D1, Id.W1, Id.P2, Id.P3];
        for (uint256 i; i < 4; i++) {
            tryAlone(placed, ids[i], abi.encodeWithSelector(V.InvalidProof.selector));
        }
    }

    function testCapWithRealProofs() external {
        removeVault();
        firstSettings.cap = OTHER_CAP;
        VaultHarness placed = place();
        bytes memory data = dataOf(Id.D1);
        vm.prank(FUNDER);
        (bool accepted,) = VAULT.call(data);
        require(accepted && placed.totalOwed() == OTHER_CAP, "the cap itself fits");
        tryAlone(placed, Id.D2, abi.encodeWithSelector(V.CapExceeded.selector, 50e6, 0));
    }

    function testMaxDepositWithRealProofs() external {
        removeVault();
        firstSettings.maxDeposit = OTHER_MAX_DEPOSIT;
        VaultHarness placed = place();
        bytes memory error_ =
            abi.encodeWithSelector(V.DepositTooLarge.selector, 100e6, OTHER_MAX_DEPOSIT);
        tryAlone(placed, Id.D1, error_);
        tryAlone(placed, Id.D2, ""); // the largest deposit itself fits
    }
}
