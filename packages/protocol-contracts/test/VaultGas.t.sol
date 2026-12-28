// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-029
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {RealCalls} from "./RealCalls.sol";
import {VaultHarness} from "./VaultBase.sol";

/// @notice Compares the gas of whole transactions with `snapshots/VaultGas.json`. Each call is its own
/// transaction, so the gas includes the 21,000 of a transaction and its data. Every proof is real. The
/// harness is at the vault's address and only sets sizes, roots and totals. Its extra functions add
/// under 100 gas to a call. The USDC is the test one:
/// the real one is a proxy and costs more for each transfer.
/// forge-config: default.isolate = true
contract VaultGasTest is RealCalls {
    uint256 constant TYPICAL = 0x155555; // a place in the state tree that needs 11 hashes

    VaultHarness harness;

    function newVault() internal override returns (GaleonVault) {
        harness = new VaultHarness(settings);
        return harness;
    }

    function setUp() public override {
        super.setUp();
        usdc.mint(FUNDER, 20_000e6);
        vm.prank(FUNDER);
        usdc.approve(VAULT, type(uint256).max);
    }

    function call(Id id) internal {
        bytes memory data = dataOf(id);
        vm.prank(senderOf(id));
        (bool accepted,) = VAULT.call(data);
        require(accepted, "refused");
    }

    function measure(Id id, string memory name) internal {
        call(id);
        uint256 used = vm.snapshotGasLastFrame("VaultGas", name);
        require(used < GAS_LIMIT, "over the relay's limit");
    }

    /// @dev The main line before `id`, then a tree of typical size.
    function typical(Id id) internal {
        for (uint256 i; i < uint256(id); i++) {
            vm.warp(timeOf(Id(i)));
            call(Id(i));
        }
        vm.warp(timeOf(id));
        harness.setSize(V.Tree.State, TYPICAL);
    }

    function testRegisterFirst() external {
        measure(Id.R1, "register 1 first");
    }

    /// @dev The last place needs a hash on each of the 18 levels.
    function testRegisterLast() external {
        harness.setRoot(V.Tree.Keystore, 12);
        harness.setSize(V.Tree.Keystore, 2 ** 18 - 1);
        measure(Id.R1, "register 2 last place, 18 hashes");
    }

    /// @dev The first one writes every slot for the first time, which is the worst case. Later ones
    /// replace a root.
    function testApprovals() external {
        vm.prank(PUBLISHER);
        vault.publishApprovals(11, 1);
        vm.snapshotGasLastFrame("VaultGas", "publishApprovals 1 first");
        vm.prank(PUBLISHER);
        vault.publishApprovals(22, 2);
        vm.snapshotGasLastFrame("VaultGas", "publishApprovals 2 later");
        vm.prank(PUBLISHER);
        vault.publishApprovals(0, 0);
        vm.snapshotGasLastFrame("VaultGas", "publishApprovals 3 nothing approved");
    }

    function testDepositFirst() external {
        measure(Id.D1, "deposit 1 first, with a fee");
    }

    function testDepositTypical() external {
        typical(Id.D2);
        measure(Id.D2, "deposit 2 typical, 11 hashes");
    }

    /// @dev Every counter, hash and balance is written for the first time, and a hash on each level.
    function testDepositWorst() external {
        harness.setRoot(V.Tree.State, 5);
        harness.setSize(V.Tree.State, 2 ** 22 - 1);
        measure(Id.D1, "deposit 3 worst, last place, with a fee");
    }

    function testWithdrawTypical() external {
        typical(Id.W1);
        measure(Id.W1, "withdraw 1 typical, 11 hashes, with a fee");
    }

    function testPrivatePayment() external {
        typical(Id.W2);
        measure(Id.W2, "withdraw 2 private payment, 11 hashes");
    }

    /// @dev Both recipients are new, the roots of the proof are old, and the note takes the last place.
    function testWithdrawWorst() external {
        V.ProofRoots memory roots = withdrawCall(Id.W1).roots;
        harness.setRoot(V.Tree.State, roots.state);
        harness.setRoot(V.Tree.State, 5);
        harness.setRoot(V.Tree.Keystore, roots.keystore);
        harness.setRoot(V.Tree.Keystore, 6);
        harness.setSize(V.Tree.State, 2 ** 22 - 1);
        call(Id.AP1);
        owe();
        measure(Id.W1, "withdraw 3 worst, last place, with a fee");
    }

    function testReturnOwn() external {
        typical(Id.P1);
        measure(Id.P1, "publicReturn 1 typical, sent by the owner");
    }

    function testReturnSigned() external {
        typical(Id.P2);
        measure(Id.P2, "publicReturn 2 typical, signed, with a fee");
    }

    function testReturnWorst() external {
        V.PublicReturnTerms memory terms = returnCall(Id.P2).terms;
        harness.setIssued(terms.commitment);
        harness.setRoot(V.Tree.Keystore, terms.keystoreRoot);
        harness.setRoot(V.Tree.Keystore, 6);
        owe();
        measure(Id.P2, "publicReturn 3 worst, signed, with a fee");
    }

    /// @dev More than any call pays out, so that no slot goes back to zero and gets a refund.
    function owe() internal {
        usdc.mint(VAULT, 1000e6);
        harness.setTotalOwed(1000e6);
    }

    /// @dev Every length in a call is fixed, so each operation has one size. Only a public return has
    /// two, because its signature can be empty. The relay's example limit is 8,192 bytes.
    function testCallSizes() external {
        size("register", Id.R1);
        size("deposit", Id.D1);
        size("publishApprovals", Id.AP1);
        size("withdraw", Id.W1);
        size("publicReturn", Id.P1);
        size("publicReturn signed", Id.P2);
        eq(dataOf(Id.D4).length, dataOf(Id.D1).length, "every deposit");
        eq(dataOf(Id.W2).length, dataOf(Id.W1).length, "every withdrawal");
    }

    function size(string memory name, Id id) internal {
        uint256 length = dataOf(id).length;
        vm.snapshotValue("CallSize", name, length);
        require(length <= 8192, "over the relay's limit");
    }
}
