// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-029
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

/// @notice Compares the gas of whole transactions with `snapshots/VaultGas.json`. Each call is its own
/// transaction, so the gas includes the 21,000 of a transaction and its data.
/// forge-config: default.isolate = true
contract VaultGasTest is VaultBase {
    function measure(GaleonVault target, string memory name) internal {
        Bindings.Registration memory m = Bindings.Registration({
            keystore: address(target),
            owner: OWNER_A,
            nullifyingKeyHash: 1111,
            authDigest: 2222,
            viewingKey: bytes32(uint256(3333)),
            nonce: 0,
            deadline: START + 1 hours
        });
        bytes memory signature = signDigest(A, Bindings.registerDigest(vaultId(address(target)), m));
        target.register(OWNER_A, 1111, 2222, bytes32(uint256(3333)), 0, m.deadline, signature);
        vm.snapshotGasLastFrame("VaultGas", name);
    }

    function testRegisterFirst() external {
        measure(vault, "register 1 first");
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

    /// @dev Every length in a call is fixed, so each operation has one size. Only a public return has
    /// two, because its signature can be empty. The relay's example limit is 8,192 bytes.
    function testCallSizes() external {
        V.DepositTerms memory deposit_;
        V.ProofRoots memory roots;
        V.WithdrawTerms memory withdraw_;
        V.PublicReturnTerms memory return_;
        bytes memory envelope = new bytes(314);
        bytes memory proof = new bytes(512);
        bytes memory signature = new bytes(65);
        bytes[] memory envelopes = new bytes[](1);
        envelopes[0] = envelope;
        size("register", abi.encodeCall(vault.register, (OWNER_A, 1, 2, 0, 0, 1, signature)));
        size("deposit", abi.encodeCall(vault.deposit, (deposit_, envelope, envelope, proof)));
        size("publishApprovals", abi.encodeCall(vault.publishApprovals, (1, 1)));
        size("withdraw", abi.encodeCall(vault.withdraw, (1, 2, roots, withdraw_, envelopes, proof)));
        size("publicReturn", abi.encodeCall(vault.publicReturn, (1, return_, "", proof)));
        size(
            "publicReturn signed",
            abi.encodeCall(vault.publicReturn, (1, return_, signature, proof))
        );
    }

    function size(string memory name, bytes memory data) internal {
        vm.snapshotValue("CallSize", name, data.length);
        require(data.length <= 8192, "over the relay's limit");
    }

    /// @dev The last place needs a hash on each of the 18 levels.
    function testRegisterLast() external {
        VaultHarness full = newHarness();
        full.setRoot(V.Tree.Keystore, 12);
        full.setSize(V.Tree.Keystore, 2 ** 18 - 1);
        measure(full, "register 2 last place, 18 hashes");
    }
}
