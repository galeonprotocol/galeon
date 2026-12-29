// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-038
pragma solidity 0.8.39;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {Errors} from "@openzeppelin/contracts/utils/Errors.sol";

import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {VaultModel} from "./VaultModel.sol";

/// @notice Calls with a gas limit. Each call is its own transaction, so it pays for the first use of every
/// address.
abstract contract GasLimits is VaultModel {
    function hasProof(Id id) internal pure returns (bool) {
        return !isRegister(id) && id != Id.AP1;
    }

    /// @dev The error of a call, or zero without one. It goes back if the call works.
    function tryOnce(Id id, bytes memory data, uint256 gasLimit) internal returns (bytes4) {
        uint256 start = vm.snapshotState();
        vm.prank(senderOf(id));
        (, bytes memory answer) = VAULT.call{gas: gasLimit}(data);
        vm.revertToState(start);
        return bytes4(answer);
    }

    /// @dev The highest limit between the two with this error, plus one.
    function firstWithout(bytes4 error_, Id id, bytes memory data, uint256 low, uint256 high)
        internal
        returns (uint256)
    {
        require(tryOnce(id, data, low) == error_ && tryOnce(id, data, high) != error_, "range");
        while (high - low > 1) {
            uint256 middle = (low + high) / 2;
            if (tryOnce(id, data, middle) == error_) low = middle;
            else high = middle;
        }
        return high;
    }

    /// @dev The lowest limit without `NotEnoughGas`. There the vault has exactly its number left at the
    /// check, and one unit of gas less in the limit is one unit less at the check.
    function firstLimit(Id id, bytes memory data) internal returns (uint256) {
        return firstWithout(V.NotEnoughGas.selector, id, data, 200_000, 400_000);
    }
}

/// @notice Real calls with too little gas. Each one gets `NotEnoughGas` or runs out of gas without an
/// error, changes nothing, and works with the same proof as soon as the gas is enough. `InvalidProof` is
/// only for a bad proof.
/// forge-config: default.isolate = true
contract LowGasTest is GasLimits {
    /// @dev Everything of the main line before `id`, and the time of `id`.
    function prepare(Id id) internal {
        if (id != Id.R1) runTo(Id(uint256(id) - 1));
        vm.warp(timeOf(id));
    }

    function isError(bytes memory answer, bytes4 selector) internal pure returns (bool) {
        return keccak256(answer) == keccak256(abi.encodeWithSelector(selector));
    }

    /// @dev One call with a gas limit. If it is refused, nothing may have changed.
    function sendWith(Id id, bytes memory data, uint256 gasLimit)
        internal
        returns (bool accepted, bytes memory answer)
    {
        watch();
        vm.recordLogs();
        vm.prank(senderOf(id));
        (accepted, answer) = VAULT.call{gas: gasLimit}(data);
        if (accepted) {
            vm.stopAndReturnStateDiff();
        } else {
            nothingChanged();
            compare();
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Every limit from far too low to enough
    // ---------------------------------------------------------------------------------------------

    /// @dev Small steps at first, where the signature and the checks run, then larger ones. The call has
    /// no error but `NotEnoughGas`, so no other outside call turns too little gas into an answer either.
    /// `accept` isn't used, because it always gives the full gas, and the first call that works is the one
    /// most likely to be incomplete.
    function raiseGas(Id id) internal {
        prepare(id);
        bytes memory data = dataOf(id);
        uint256 named;
        uint256 afterProof;
        uint256 gasLimit;
        while (gasLimit <= GAS_LIMIT) {
            gasLimit += gasLimit < 60_000 ? 250 : 2_500;
            (bool accepted, bytes memory answer) = sendWith(id, data, gasLimit);
            if (accepted) {
                follow(id);
                rebuild();
                require((named != 0) == hasProof(id), "NotEnoughGas");
                require((afterProof != 0) == hasProof(id), "no limit after the proof");
                return;
            }
            require(!isError(answer, V.InvalidProof.selector), "a good proof was called invalid");
            if (isError(answer, V.NotEnoughGas.selector)) {
                require(afterProof == 0, "NotEnoughGas with more gas");
                named++;
            } else {
                eq(answer.length, 0, "another error");
                if (named != 0) afterProof++;
            }
        }
        revert("never enough");
    }

    function testRegistration() external {
        raiseGas(Id.R1);
    }

    function testDeposit() external {
        raiseGas(Id.D1);
    }

    function testApprovals() external {
        raiseGas(Id.AP1);
    }

    function testWithdrawal() external {
        raiseGas(Id.W1);
    }

    function testPrivatePayment() external {
        raiseGas(Id.W2);
    }

    function testReturnByTheOwner() external {
        raiseGas(Id.P1);
    }

    function testSignedReturn() external {
        raiseGas(Id.P2);
    }

    /// @dev With the full gas right after a call that had too little.
    function testTheFullGasAfterTooLittle() external {
        uint256 calls;
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (hasProof(id)) {
                calls++;
                (bool accepted, bytes memory answer) = sendWith(id, dataOf(id), 200_000);
                require(!accepted && isError(answer, V.NotEnoughGas.selector), "not too little");
            }
            accept(id);
        }
        eq(calls, 8, "calls");
    }

    // ---------------------------------------------------------------------------------------------
    // Bad proofs, and the order of the checks
    // ---------------------------------------------------------------------------------------------

    /// @dev The same call with a point outside the curve, which uses all the gas it gets, or with a good
    /// proof of another call.
    function withBadProof(Id id, bool offCurve) internal view returns (bytes memory) {
        bytes memory proof = proofOf(id);
        if (offCurve) proof[127] ^= 0x01;
        else proof = proofOf(isDeposit(id) ? Id.D4 : isReturn(id) ? Id.P3 : Id.W5);
        return withProof(id, proof);
    }

    function withProof(Id id, bytes memory proof) internal view returns (bytes memory) {
        if (isDeposit(id)) {
            DepositCall memory d = depositCall(id);
            d.proof = proof;
            return encode(d);
        }
        if (isReturn(id)) {
            ReturnCall memory r = returnCall(id);
            r.proof = proof;
            return encode(r);
        }
        WithdrawCall memory w = withdrawCall(id);
        w.proof = proof;
        return encode(w);
    }

    /// @dev With the full gas and with the lowest that passes the check. Below that, nobody looked at the
    /// proof. One of the wrong length needs no verifier, so it is invalid with less gas too.
    function testBadProofs() external {
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (hasProof(id)) {
                uint256 limit = firstLimit(id, dataOf(id));
                for (uint256 kind; kind < 2; kind++) {
                    bytes memory data = withBadProof(id, kind == 0);
                    refuse(senderOf(id), data, abi.encodeWithSelector(V.InvalidProof.selector));
                    refuseWith(id, data, limit, V.InvalidProof.selector);
                    refuseWith(id, data, limit - 1, V.NotEnoughGas.selector);
                }
                refuseWith(id, withProof(id, new bytes(511)), 200_000, V.InvalidProof.selector);
            }
            accept(id);
        }
    }

    /// @dev The vault puts no cap on it, so that a later rise in prices can't block a withdrawal for good.
    /// A point outside the curve uses all the gas the verifier gets, which shows how much that is.
    function testAVerifierGetsAllTheGas() external {
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (hasProof(id)) {
                bytes memory data = withBadProof(id, true);
                uint256 used = gasleft();
                require(tryOnce(id, data, GAS_LIMIT) == V.InvalidProof.selector, "another error");
                used -= gasleft();
                require(used > GAS_LIMIT * 9 / 10, "the verifier got less");
            }
            accept(id);
        }
    }

    function refuseWith(Id id, bytes memory data, uint256 gasLimit, bytes4 selector) internal {
        (bool accepted, bytes memory answer) = sendWith(id, data, gasLimit);
        require(!accepted && isError(answer, selector), "another answer");
    }

    /// @dev What is final is said with little gas too, because the gas is checked after every other check.
    function testFinalAnswersNeedLittleGas() external {
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            accept(id);
            if (!hasProof(id)) continue;
            bytes4 expected =
                isDeposit(id) ? V.CommitmentAlreadyUsed.selector : V.NullifierAlreadySpent.selector;
            require(tryOnce(id, dataOf(id), 200_000) == expected, "another error");
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Deployment
    // ---------------------------------------------------------------------------------------------

    /// @dev Foundry replaces `new` with a cheatcode that has its own out-of-gas error, so this doesn't use
    /// it.
    function create(bytes memory code) external returns (address other) {
        assembly ("memory-safe") {
            other := create(0, add(code, 32), mload(code))
            if iszero(other) {
                returndatacopy(0, 0, returndatasize())
                revert(0, returndatasize())
            }
        }
    }

    /// @dev The constructor asks the hash contracts and the verifiers too. With the right contracts it
    /// never says `WrongSetting`, whatever the gas.
    function testDeploymentOfTheCode() external {
        bytes memory code =
            bytes.concat(type(UpgradeableGaleonVault).creationCode, abi.encode(fixedValues));
        uint256 named;
        for (uint256 gasLimit = 50_000; gasLimit <= GAS_LIMIT;) {
            try this.create{gas: gasLimit}(code) returns (address other) {
                require(other.code.length == vaultCode.code.length, "not deployed");
                require(named != 0, "never too little");
                return;
            } catch (bytes memory answer) {
                if (isError(answer, V.NotEnoughGas.selector)) named++;
                else eq(answer.length, 0, "another error");
            }
            gasLimit += gasLimit < 1_500_000 ? 2_500 : 50_000;
        }
        revert("never enough");
    }

    /// @dev The proxy is created and initialised in one transaction. With too little gas there is no vault,
    /// and never one without its settings.
    function testDeploymentOfTheProxy() external {
        bytes memory code =
            bytes.concat(type(ERC1967Proxy).creationCode, abi.encode(vaultCode, startCall()));
        uint256 failed;
        for (uint256 gasLimit = 30_000; gasLimit <= GAS_LIMIT; gasLimit += 1_000) {
            try this.create{gas: gasLimit}(code) returns (address other) {
                UpgradeableGaleonVault created = UpgradeableGaleonVault(other);
                require(other.code.length == VAULT.code.length, "not deployed");
                require(created.implementation() == vaultCode && created.release() == 1, "code");
                require(created.approvalsEncryptionKey() == APPROVALS_KEY, "last setting");
                require(failed != 0, "never too little");
                return;
            } catch (bytes memory answer) {
                failed++;
                // The library has its own error for a first call that failed without one.
                if (!isError(answer, Errors.FailedCall.selector)) {
                    eq(answer.length, 0, "another error");
                }
            }
        }
        revert("never enough");
    }
}

/// @notice Compares the vault's three numbers with what each real verifier needs for each real proof. The
/// need comes from a second vault, deployed at the same address with the same contracts. Its code only
/// differs in the three numbers, so the gas on the way to a verifier is the same. The gas is that of the
/// whole call to the proxy, so each margin also has the 1/64 that the proxy keeps back.
/// forge-config: default.isolate = true
contract ProofGasTest is GasLimits {
    // The same numbers as in the vault.
    uint24 constant DEPOSIT_PROOF_GAS = 222_500;
    uint24 constant WITHDRAWAL_PROOF_GAS = 256_000;
    uint24 constant PUBLIC_RETURN_PROOF_GAS = 247_500;

    // How far each number may be above the measured need. The normal build has about 2,500 to spare. The
    // one without the Yul optimizer needs up to 2,152 more, and must fit too.
    uint256 constant LEAST_MARGIN = 500;
    uint256 constant MOST_MARGIN = 3_000;

    /// @dev Taken off each number in the vault that is deployed next.
    uint24 less;

    /// @dev `forge test -vv` prints this event.
    event log_named_uint(string name, uint256 value);

    function proofGas(Id id) internal pure returns (uint24) {
        if (isDeposit(id)) return DEPOSIT_PROOF_GAS;
        return isReturn(id) ? PUBLIC_RETURN_PROOF_GAS : WITHDRAWAL_PROOF_GAS;
    }

    /// @dev Each test deploys its own vaults.
    function setUp() public override {}

    function deployWith(uint24 less_) internal {
        less = less_;
        super.setUp();
    }

    function newCode() internal override returns (address) {
        bytes memory code = type(UpgradeableGaleonVault).creationCode;
        lower(code, DEPOSIT_PROOF_GAS);
        lower(code, WITHDRAWAL_PROOF_GAS);
        lower(code, PUBLIC_RETURN_PROOF_GAS);
        return deploy(bytes.concat(code, abi.encode(fixedValues)));
    }

    /// @dev Finds a number in the code, where an instruction puts its three bytes on the stack.
    function lower(bytes memory code, uint24 number) internal view {
        bytes4 push = bytes4(bytes.concat(hex"62", bytes3(number))); // PUSH3
        bytes3 other = bytes3(number - less);
        uint256 found;
        for (uint256 i; i + 4 <= code.length; i++) {
            bytes32 part;
            assembly ("memory-safe") {
                part := mload(add(add(code, 32), i))
            }
            if (bytes4(part) != push) continue;
            found++;
            for (uint256 j; j < 3; j++) {
                code[i + 1 + j] = other[j];
            }
        }
        require(found != 0, "the vault has another number");
    }

    /// @dev For each call of the main line, the first gas limit without this error, from a range that
    /// starts below the vault's number.
    function firstLimits(bytes4 error_) internal returns (uint256[] memory limits) {
        limits = new uint256[](LINE);
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (hasProof(id)) {
                limits[i] = firstWithout(error_, id, dataOf(id), 200_000, 400_000);
            }
            accept(id);
        }
    }

    /// @dev With numbers that are 100,000 lower, the vault asks a verifier that has too little gas. The
    /// first limit without `InvalidProof` then shows the real need.
    function testTheNumbersAreJustAboveTheNeed() external {
        uint256 start = vm.snapshotState();
        deployWith(0);
        uint256[] memory limits = firstLimits(V.NotEnoughGas.selector);
        vm.revertToState(start);
        deployWith(100_000);
        uint256[] memory needs = firstLimits(V.InvalidProof.selector);
        for (uint256 i; i < LINE; i++) {
            if (!hasProof(Id(i))) continue;
            uint256 margin = limits[i] - needs[i];
            string memory name = string.concat("gas needed at the check, call ", vm.toString(i));
            emit log_named_uint(name, proofGas(Id(i)) - margin);
            require(margin >= LEAST_MARGIN, "too close to the need");
            require(margin <= MOST_MARGIN, "too far above the need");
        }
    }

    /// @dev Exactly at the vault's number the proof is accepted, and the call runs out of gas later. So
    /// the check refuses no call that could work.
    function testTheCheckStopsNoCallThatCouldWork() external {
        deployWith(0);
        for (uint256 i; i < LINE; i++) {
            Id id = Id(i);
            vm.warp(timeOf(id));
            if (hasProof(id)) {
                bytes memory data = dataOf(id);
                uint256 limit = firstLimit(id, data);
                for (uint256 more; more <= MOST_MARGIN; more += 100) {
                    vm.prank(senderOf(id));
                    (bool accepted, bytes memory answer) = VAULT.call{gas: limit + more}(data);
                    require(!accepted && answer.length == 0, "not a plain failure");
                }
            }
            accept(id);
        }
    }
}
