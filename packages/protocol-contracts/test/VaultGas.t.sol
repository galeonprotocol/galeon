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

    /// @dev The last place needs a hash on each of the 18 levels.
    function testRegisterLast() external {
        VaultHarness full = newHarness();
        full.setRoot(V.Tree.Keystore, 12);
        full.setSize(V.Tree.Keystore, 2 ** 18 - 1);
        measure(full, "register 2 last place, 18 hashes");
    }
}
