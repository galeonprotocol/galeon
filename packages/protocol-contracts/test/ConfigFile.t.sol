// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-047
pragma solidity 0.8.39;

import {FIELD_SIZE} from "../src/Poseidon.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {Vm} from "./TreeBase.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice Opens the fixed numbers of the vault to the test. Never used as a vault.
contract FixedNumbers is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {
        require(block.chainid == 31337, "tests only");
    }

    function trees() external pure returns (uint256 state, uint256 keystore, uint256 approved) {
        return (STATE_DEPTH, KEYSTORE_DEPTH, APPROVED_PLACES);
    }

    function noteLeafTag() external pure returns (uint256) {
        return NOTE_LEAF_TAG;
    }

    function envelopeLength() external pure returns (uint256) {
        return ENVELOPE_LENGTH;
    }
}

/// @notice `configId` is the hash of `test/vectors/config.json`, and the file says what the vault really
/// does. `local/config.test.mjs` compares the verification keys, which are in another package.
contract ConfigFileTest is VaultModel {
    string constant CONFIG = "test/vectors/config.json";

    function number(string memory key_) internal view returns (uint256) {
        return this.readNumber(CONFIG, key_);
    }

    function testConfigId() external view {
        bytes32 hash = keccak256(vm.readFileBinary(CONFIG));
        require(hash == CONFIG_ID && hash == vault.configId(), "configId");
    }

    function testFixedNumbers() external {
        FixedNumbers fixed_ = new FixedNumbers(fixedValues);
        (uint256 state, uint256 keystore, uint256 approved) = fixed_.trees();
        eq(number(".trees.state.maxDepth"), state, "state depth");
        eq(number(".trees.state.maxLeaves"), 2 ** state, "state leaves");
        eq(number(".trees.keystore.maxDepth"), keystore, "keystore depth");
        eq(number(".trees.keystore.maxLeaves"), 2 ** keystore, "keystore leaves");
        eq(number(".trees.approvedLabels.maxLeaves"), approved, "approved leaves");
        eq(2 ** number(".trees.approvedLabels.maxDepth"), approved, "approved depth");
        eq(number(".trees.noteLeafTag"), fixed_.noteLeafTag(), "note leaf tag");
        eq(number(".envelope.bytes"), fixed_.envelopeLength(), "envelope");
        eq(number(".scalarField"), FIELD_SIZE, "field size");
    }

    /// @dev What the vault passes to each verifier in a real call, word by word, has the value that the
    /// configuration names in that place.
    function testSignalOrder() external {
        runTo(Id.R2);
        vm.warp(timeOf(Id.D1));
        checkSignals(Id.D1, "deposit", address(fixedValues.depositVerifier));
        accept(Id.D1);
        vm.warp(timeOf(Id.D2));
        accept(Id.D2);
        accept(Id.AP1);
        checkSignals(Id.W1, "transact_1x1", address(fixedValues.withdrawalVerifier));
        checkSignals(Id.P3, "publicReturn", address(fixedValues.publicReturnVerifier));
    }

    function checkSignals(Id id, string memory shape, address verifier) internal {
        string memory path = string.concat(".shapes.", shape, ".signals");
        string[] memory names = vm.parseJsonStringArray(vm.readFile(CONFIG), path);
        uint256[] memory expected = new uint256[](names.length);
        for (uint256 i; i < names.length; i++) {
            bytes32 name = keccak256(bytes(names[i]));
            if (isDeposit(id)) expected[i] = ofDeposit(depositCall(id), name);
            else if (isReturn(id)) expected[i] = ofReturn(returnCall(id), name);
            else expected[i] = ofWithdrawal(withdrawCall(id), name);
            // The context comes last in the values that the wallet library made.
            if (name == keccak256("context")) expected[i] = signals(id)[names.length - 1];
            require(expected[i] != 0, names[i]);
            for (uint256 j; j < i; j++) {
                require(expected[i] != expected[j], "two equal signals show no order");
            }
        }
        uint256 start = vm.snapshotState();
        bytes memory data = dataOf(id);
        watch();
        vm.prank(senderOf(id));
        (bool accepted,) = VAULT.call(data);
        Vm.AccountAccess[] memory calls = vm.stopAndReturnStateDiff();
        require(accepted, "refused");
        uint256 found;
        for (uint256 i; i < calls.length; i++) {
            if (calls[i].accessor != VAULT || calls[i].account != verifier) continue;
            found++;
            bytes memory sent = calls[i].data;
            eq(sent.length, 4 + 512 + 32 * names.length, "length");
            for (uint256 j; j < names.length; j++) {
                uint256 word;
                assembly ("memory-safe") {
                    word := mload(add(add(sent, 548), mul(j, 32))) // after length, selector and proof
                }
                eq(word, expected[j], names[j]);
            }
        }
        eq(found, 1, "calls to the verifier");
        vm.revertToState(start);
    }

    function ofDeposit(DepositCall memory c, bytes32 name) internal pure returns (uint256) {
        if (name == keccak256("outputCommitment")) return c.terms.commitment;
        if (name == keccak256("tokenId")) return uint160(USDC);
        if (name == keccak256("value")) return c.terms.value;
        return 0;
    }

    function ofWithdrawal(WithdrawCall memory c, bytes32 name) internal pure returns (uint256) {
        if (name == keccak256("nullifierHashes[0]")) return c.nullifier;
        if (name == keccak256("outputCommitments[0]")) return c.commitment;
        if (name == keccak256("stateRoot")) return c.roots.state;
        if (name == keccak256("keystoreRoot")) return c.roots.keystore;
        if (name == keccak256("associationSetRoot")) return c.roots.approved;
        if (name == keccak256("amountOut")) return c.terms.amountOut;
        if (name == keccak256("tokenIdOut")) return uint160(USDC);
        return 0;
    }

    function ofReturn(ReturnCall memory c, bytes32 name) internal pure returns (uint256) {
        if (name == keccak256("nullifierHash")) return c.nullifier;
        if (name == keccak256("commitment")) return c.terms.commitment;
        if (name == keccak256("keystoreRoot")) return c.terms.keystoreRoot;
        if (name == keccak256("ownerAddress")) return uint160(c.terms.owner);
        if (name == keccak256("value")) return c.terms.value;
        if (name == keccak256("tokenId")) return uint160(USDC);
        if (name == keccak256("label")) return c.terms.label;
        return 0;
    }
}
