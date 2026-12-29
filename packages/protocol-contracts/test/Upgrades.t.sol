// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-056
pragma solidity 0.8.39;

import {IERC1967} from "@openzeppelin/contracts/interfaces/IERC1967.sol";
import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";
import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts/proxy/utils/UUPSUpgradeable.sol";

import {Bindings} from "../src/Bindings.sol";
import {FixedGaleonVault} from "../src/FixedGaleonVault.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V, IUpgradeableGaleonVault as U} from "../src/IGaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {AdminCalls} from "./AdminCalls.sol";
import {
    ChangingRelease,
    FourthRelease,
    MarkingRelease,
    OddRelease,
    SecondRelease,
    ShiftedRelease,
    StuckRelease,
    ThievingRelease,
    ThirdRelease,
    VotingRelease
} from "./LaterReleases.sol";
import {TestUsdc} from "./TestUsdc.sol";

/// @notice Upgrades of a vault in use, with real proofs from before and after, and every upgrade that must
/// be refused. After each refused one, every slot that was written has its old value again.
contract UpgradesTest is AdminCalls {
    SecondRelease second;
    ThirdRelease third;
    FourthRelease fourth;

    function setUp() public override {
        super.setUp();
        second = new SecondRelease(fixedValues);
        third = new ThirdRelease(fixedValues);
        fourth = new FourthRelease(fixedValues);
    }

    function stateChanged() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(UpgradeableGaleonVault.StateChanged.selector);
    }

    function notAVault(address account) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(UpgradeableGaleonVault.NotAVault.selector, account);
    }

    function notHigher(uint64 current, uint64 offered) internal pure returns (bytes memory) {
        return
            abi.encodeWithSelector(
                UpgradeableGaleonVault.ReleaseNotHigher.selector, current, offered
            );
    }

    function notUpgradeAdmin(address caller) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(UpgradeableGaleonVault.CallerNotUpgradeAdmin.selector, caller);
    }

    function notPending(address caller) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.CallerNotPendingAdmin.selector, caller);
    }

    function reentrant() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.ReentrantCall.selector);
    }

    function spentError(Id id) internal view returns (bytes memory) {
        return abi.encodeWithSelector(V.NullifierAlreadySpent.selector, signals(id)[0]);
    }

    // ---------------------------------------------------------------------------------------------
    // Upgrades that work
    // ---------------------------------------------------------------------------------------------

    /// @dev External, so that each run starts with empty memory.
    function lineWithUpgradeAfter(uint256 last) external {
        for (uint256 i; i < LINE; i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
            if (i == last) upgrade(address(second), "");
        }
        refuse(Id.W1, spentError(Id.W1));
        refuse(Id.P2, spentError(Id.P2));
        eq(vault.totalOwed(), 0, "everything is paid out");
        rebuild();
    }

    /// @dev The whole main line, with an upgrade after each of its calls in turn.
    function testUpgradeAfterEachCall() external {
        for (uint256 i; i < LINE; i++) {
            uint256 start = vm.snapshotState();
            this.lineWithUpgradeAfter(i);
            vm.revertToState(start);
        }
    }

    /// @dev Notes, spent notes and approvals from before. W4 is made against a state root that W1 replaced,
    /// and P3 against a keystore root that R2 replaced.
    function testProofsFromBeforeTheUpgrade() external {
        runTo(Id.AP1);
        uint256 start = vm.snapshotState();
        upgrade(address(second), "");
        vm.warp(timeOf(Id.W1));
        accept(Id.P3);
        refuse(Id.W1, spentError(Id.W1));
        vm.revertToState(start);

        vm.warp(timeOf(Id.W1));
        accept(Id.W1);
        upgrade(address(second), "");
        refuse(Id.W1, spentError(Id.W1));
        refuse(Id.P3, spentError(Id.P3));
        vm.warp(timeOf(Id.W1) + 30 minutes);
        refuse(
            Id.W4,
            abi.encodeWithSelector(
                V.StateRootExpired.selector, withdrawCall(Id.W4).roots.state, timeOf(Id.W1)
            )
        );
        vm.warp(timeOf(Id.W2));
        accept(Id.W4);
        accept(Id.W2);
        accept(Id.P1);
        rebuild();
    }

    /// @dev A release with a broken upgrade function would stop at the second one.
    function testUpgradesInARow() external {
        runTo(Id.W1);
        eq(uint256(vm.load(VAULT, bytes32(uint256(65)))), 0, "free");
        upgrade(address(second), abi.encodeCall(SecondRelease.setAdded, (7)));
        eq(SecondRelease(VAULT).added(), 7, "new variable");
        eq(uint256(vm.load(VAULT, bytes32(uint256(65)))), 7, "its slot");
        vm.warp(timeOf(Id.W2));
        accept(Id.W2);
        upgrade(address(third), "");
        eq(SecondRelease(VAULT).added(), 7, "after the third release");
        vm.warp(timeOf(Id.W3));
        accept(Id.W3);
        upgrade(address(fourth), "");
        eq(SecondRelease(VAULT).added(), 7, "after the fourth release");
        for (uint256 i = uint256(Id.D3); i < LINE; i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
        refuseUpgrade(vaultCode, "", notHigher(4, 1));
        refuseUpgrade(address(third), "", notHigher(4, 3));
        refuseUpgrade(address(fourth), "", notHigher(4, 4));
        rebuild();
    }

    /// @dev Sends a call to a new operation, and compares the whole vault: nothing old may change.
    function useNew(bytes memory data) internal {
        finish(mustWork(STRANGER, data));
    }

    /// @dev Two releases in a row that add variables, maps and an operation. Money, notes, spent notes and
    /// approvals from before each of them still work, and so does what the first one added.
    function testReleasesWithNewMapsAndOperations() external {
        MarkingRelease marking = MarkingRelease(VAULT);
        VotingRelease voting = VotingRelease(VAULT);
        uint256[3] memory notes = [signals(Id.D1)[0], signals(Id.D2)[0], signals(Id.W1)[1]];
        address next = address(new MarkingRelease(fixedValues));
        address last = address(new VotingRelease(fixedValues));

        runTo(Id.AP1);
        bytes memory start = abi.encodeCall(MarkingRelease.startMarks, ("marks"));
        upgradeAndStart(next, start, 2);
        refuse(STRANGER, start, initialised());
        useNew(abi.encodeCall(MarkingRelease.mark, (notes[0])));
        vm.warp(timeOf(Id.W1));
        accept(Id.W1);
        useNew(abi.encodeCall(MarkingRelease.mark, (notes[2])));

        upgrade(last, "");
        refuse(Id.W1, spentError(Id.W1));
        refuse(STRANGER, start, initialised());
        useNew(abi.encodeCall(MarkingRelease.mark, (notes[1])));
        useNew(abi.encodeCall(VotingRelease.vote, (notes[0])));
        for (uint256 i = uint256(Id.W2); i < LINE; i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
        refuse(Id.W1, spentError(Id.W1));
        refuse(Id.P2, spentError(Id.P2));
        eq(vault.totalOwed(), 0, "everything is paid out");
        rebuild();

        eq(marking.markCount(), 3, "marks");
        eq(marking.marksOf(STRANGER), 3, "marks of the caller");
        uint256[3] memory values = [uint256(100e6), 50e6, 0]; // only a deposit has a public value
        for (uint256 i; i < 3; i++) {
            (uint128 value, address by) = marking.marks(notes[i]);
            require(value == values[i] && by == STRANGER, "mark");
        }
        require(marking.title() == "marks", "title");
        (uint256 ofAccounts, uint256 ofNotes) = marking.newTestRecords();
        require(ofAccounts == ~uint256(5) && ofNotes == ~uint256(6), "new test records");
        require(voting.votes(notes[0], STRANGER) && voting.voted(0) == notes[0], "vote");
        eq(uint256(vm.load(VAULT, bytes32(uint256(65)))), 3, "slot of the first new variable");
        eq(uint256(vm.load(VAULT, bytes32(uint256(70)))), 1, "slot of the last new variable");
    }

    /// @dev Numbers may be left out.
    function testUpgradeSkipsARelease() external {
        runTo(Id.AP1);
        upgrade(address(fourth), "");
        vm.warp(timeOf(Id.W1));
        accept(Id.W1);
        refuseUpgrade(address(second), "", notHigher(4, 2));
        rebuild();
    }

    // ---------------------------------------------------------------------------------------------
    // Upgrades that are refused before the switch
    // ---------------------------------------------------------------------------------------------

    function testRefusesEachOtherFixedValue() external {
        runTo(Id.W1);
        // Every contract is a right one at another address, so only the comparison can notice it.
        uint256[9] memory others = [
            uint256(uint160(address(new TestUsdc()))),
            CAP + 1,
            2,
            uint256(CONFIG_ID) ^ 1,
            uint160(deploy(creationCode(".poseidon2.creationCode"))),
            uint160(deploy(creationCode(".poseidon3.creationCode"))),
            uint160(deploy(verifierCode("deposit"))),
            uint160(deploy(verifierCode("withdrawal"))),
            uint160(deploy(verifierCode("publicReturn")))
        ];
        for (uint256 i; i < 9; i++) {
            bytes memory encoded = abi.encode(fixedValues);
            uint256 other = others[i];
            assembly ("memory-safe") {
                mstore(add(add(encoded, 32), mul(i, 32)), other)
            }
            address next = address(new SecondRelease(abi.decode(encoded, (GaleonVault.Fixed))));
            refuseUpgrade(
                next,
                "",
                abi.encodeWithSelector(UpgradeableGaleonVault.FixedValueChanged.selector, i)
            );
        }
    }

    function testRefusesTheSameRelease() external {
        runTo(Id.W1);
        refuseUpgrade(vaultCode, "", notHigher(1, 1));
        refuseUpgrade(address(new UpgradeableGaleonVault(fixedValues)), "", notHigher(1, 1));
        refuseUpgrade(VAULT, "", notHigher(1, 1));
    }

    function testRefusesWhatIsNotAVault() external {
        runTo(Id.W1);
        address[6] memory others = [
            address(0),
            address(1), // answers with nothing
            STRANGER,
            USDC,
            address(fixedValues.depositVerifier),
            // The same core and the same fixed values, but it could never be upgraded again.
            address(new FixedGaleonVault(fixedValues, firstSettings))
        ];
        for (uint256 i; i < others.length; i++) {
            refuseUpgrade(others[i], "", notAVault(others[i]));
        }
        // A whole vault, not the code of one.
        address proxy = address(new ERC1967Proxy(address(second), startCall()));
        refuseUpgrade(
            proxy,
            "",
            abi.encodeWithSelector(ERC1967Utils.ERC1967InvalidImplementation.selector, proxy)
        );
    }

    function testRefusesOddAnswersBeforeTheSwitch() external {
        runTo(Id.R1);
        for (uint256 i = 1; i < 4; i++) {
            OddRelease.Kind kind = OddRelease.Kind(i);
            address next = odd(GaleonVault.fixedValues.selector, kind, true);
            refuseUpgrade(next, "", notAVault(next));
        }
        refuseOddReleases(true);
    }

    /// @dev Each way to answer the release number wrongly, on one side of the switch. The real number is 2 or
    /// 3. A number that is higher too, but not the same on both sides, is only noticed after the switch.
    function refuseOddReleases(bool directly) internal {
        bytes4 read = U.release.selector;
        address[2] memory reals = [address(second), address(third)];
        for (uint256 i; i < 2; i++) {
            for (uint256 j; j < 6; j++) {
                OddRelease.Kind kind = OddRelease.Kind(j);
                address next = odd(reals[i], read, kind, directly);
                bytes memory error_ = notAVault(directly ? next : VAULT);
                if (kind == OddRelease.Kind.OtherAnswer) error_ = stateChanged();
                if (kind == OddRelease.Kind.Above64Bits) error_ = "";
                if (kind == OddRelease.Kind.One) error_ = notHigher(1, 1);
                refuseUpgrade(next, "", error_);
            }
        }
    }

    function testRefusesEveryOtherCaller() external {
        runTo(Id.W1);
        nameUpgradeAdmin(DESTINATION);
        address[11] memory callers = [
            SETTINGS_ADMIN,
            PUBLISHER,
            DEPLOYER,
            OWNER_A,
            FUNDER,
            STRANGER,
            DESTINATION, // named, but it hasn't accepted
            USDC,
            VAULT,
            address(second),
            address(this)
        ];
        for (uint256 i; i < callers.length; i++) {
            address caller = callers[i];
            bytes memory error_ = notUpgradeAdmin(caller);
            refuse(caller, upgradeCall(address(second), ""), error_);
            refuse(
                caller, abi.encodeCall(UpgradeableGaleonVault.nameUpgradeAdmin, (caller)), error_
            );
            refuse(caller, abi.encodeCall(UpgradeableGaleonVault.giveUpUpgrades, ()), error_);
            if (caller == DESTINATION) continue;
            refuse(
                caller,
                abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ()),
                notPending(caller)
            );
        }
        upgrade(address(second), ""); // the upgrade admin itself
    }

    // ---------------------------------------------------------------------------------------------
    // Upgrades that are refused after the switch
    // ---------------------------------------------------------------------------------------------

    /// @dev The call that comes with the upgrade changes one thing at a time.
    function testRefusesACallThatChangesTheState() external {
        runTo(Id.W1);
        vm.roll(block.number + 10); // so that another deployment block is possible
        ChangingRelease next = new ChangingRelease(fixedValues);
        for (uint256 i; i < next.CHANGES(); i++) {
            refuseUpgrade(
                address(next), abi.encodeCall(ChangingRelease.change, (i)), stateChanged()
            );
        }
        // The same call without a change is accepted.
        upgrade(address(next), abi.encodeCall(ChangingRelease.change, (next.CHANGES())));
    }

    function testRefusesMovedVariables() external {
        runTo(Id.W1);
        refuseUpgrade(address(new ShiftedRelease(fixedValues)), "", stateChanged());
    }

    function odd(bytes4 read, OddRelease.Kind kind, bool directly) internal returns (address) {
        return odd(address(second), read, kind, directly);
    }

    function odd(address real, bytes4 read, OddRelease.Kind kind, bool directly)
        internal
        returns (address)
    {
        return address(new OddRelease(real, read, kind, directly, ERC1967Utils.IMPLEMENTATION_SLOT));
    }

    /// @dev Each read that is compared, with each way to answer wrongly, and only through the proxy.
    function testRefusesEachOddReadAfterTheSwitch() external {
        runTo(Id.R1);
        bytes4[13] memory reads = [
            GaleonVault.fixedValues.selector,
            V.deploymentBlock.selector,
            V.summary.selector,
            V.totalOwed.selector,
            V.cap.selector,
            V.maxDeposit.selector,
            V.approvalsPublisher.selector,
            V.approvalsEncryptionKey.selector,
            V.settingsAdmin.selector,
            V.pendingSettingsAdmin.selector,
            U.upgradeAdmin.selector,
            U.pendingUpgradeAdmin.selector,
            UpgradeableGaleonVault.hiddenValues.selector
        ];
        for (uint256 i; i < reads.length; i++) {
            for (uint256 j; j < 4; j++) {
                OddRelease.Kind kind = OddRelease.Kind(j);
                bool reverts = kind == OddRelease.Kind.Reverts;
                refuseUpgrade(
                    odd(reads[i], kind, false), "", reverts ? notAVault(VAULT) : stateChanged()
                );
            }
        }
        refuseOddReleases(false);
    }

    function testRefusesAnotherProxyType() external {
        runTo(Id.W1);
        bytes32 slot = ERC1967Utils.IMPLEMENTATION_SLOT;
        OddRelease.Kind kind = OddRelease.Kind.OtherAnswer;
        bytes32 other = bytes32(uint256(slot) ^ 1);
        refuseUpgrade(
            address(new OddRelease(address(second), 0, kind, true, other)),
            "",
            abi.encodeWithSelector(UUPSUpgradeable.UUPSUnsupportedProxiableUUID.selector, other)
        );
        address none = address(new OddRelease(address(second), 0, kind, true, 0));
        refuseUpgrade(
            none,
            "",
            abi.encodeWithSelector(ERC1967Utils.ERC1967InvalidImplementation.selector, none)
        );
        // With the right type the same code is accepted, so nothing else refused it.
        upgrade(address(new OddRelease(address(second), 0, kind, true, slot)), "");
    }

    /// @dev What only a review can notice. The first one shows why two upgrades in a row are rehearsed.
    function testWhatTheComparisonsMiss() external {
        runTo(Id.AP1);
        uint256 start = vm.snapshotState();
        upgrade(address(new StuckRelease(fixedValues)), "");
        refuseUpgrade(address(third), "", abi.encodeWithSignature("Error(string)", "stuck"));
        vm.warp(timeOf(Id.W1));
        accept(Id.W1);
        vm.revertToState(start);

        address thief = address(new ThievingRelease(fixedValues));
        bytes memory data = abi.encodeCall(ThievingRelease.take, (STRANGER, OWNER_A));
        mustWork(UPGRADE_ADMIN, upgradeCall(thief, data));
        eq(usdc.balanceOf(STRANGER), 150e6, "all the money");
        eq(usdc.balanceOf(VAULT), 0, "nothing left");
        eq(vault.totalOwed(), 150e6, "and still owed");
        eq(vault.ownerRecord(OWNER_A).nullifyingKeyHash, 1, "another nullifying key");
        eq(uint256(vm.load(VAULT, bytes32(uint256(2)))), 1, "another node in the state tree");
    }

    // ---------------------------------------------------------------------------------------------
    // The library's own dangers
    // ---------------------------------------------------------------------------------------------

    /// @dev Everything that changes a vault, with valid values where they matter.
    function operations(address target) internal view returns (bytes[] memory calls) {
        calls = new bytes[](15);
        // Signed for this very address, so nothing else about it is wrong.
        RegisterCall memory r = registerCall(Id.R1);
        r.message.keystore = target;
        r.signature = signDigest(A, Bindings.registerDigest(vaultId(target), r.message));
        calls[0] = encode(r);
        calls[1] = dataOf(Id.D1);
        calls[2] = dataOf(Id.AP1);
        calls[3] = dataOf(Id.W1);
        calls[4] = dataOf(Id.P2);
        calls[5] = abi.encodeCall(GaleonVault.setCap, (1));
        calls[6] = abi.encodeCall(GaleonVault.setMaxDeposit, (1));
        calls[7] = abi.encodeCall(GaleonVault.setApprovalsPublisher, (STRANGER));
        calls[8] = abi.encodeCall(GaleonVault.setApprovalsEncryptionKey, (bytes32(uint256(1))));
        calls[9] = abi.encodeCall(GaleonVault.nameSettingsAdmin, (STRANGER));
        calls[10] = abi.encodeCall(GaleonVault.acceptSettingsAdmin, ());
        calls[11] = abi.encodeCall(UpgradeableGaleonVault.nameUpgradeAdmin, (STRANGER));
        calls[12] = abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ());
        calls[13] = abi.encodeCall(UpgradeableGaleonVault.giveUpUpgrades, ());
        calls[14] = upgradeCall(address(third), "");
    }

    /// @dev Its admins are zero, so that sender would pass every check of a caller.
    function testTheCodeContractIsNoVault() external {
        address[2] memory codes = [vaultCode, address(second)];
        address[3] memory senders = [address(0), UPGRADE_ADMIN, STRANGER];
        for (uint256 i; i < codes.length; i++) {
            bytes[] memory calls = operations(codes[i]);
            for (uint256 j; j < calls.length * senders.length; j++) {
                refuseDirect(
                    codes[i],
                    senders[j % senders.length],
                    calls[j / senders.length],
                    abi.encodeWithSelector(UUPSUpgradeable.UUPSUnauthorizedCallContext.selector)
                );
            }
            refuseDirect(codes[i], STRANGER, startCall(), initialised());
        }
    }

    function refuseDirect(address code, address sender, bytes memory data, bytes memory error_)
        internal
    {
        watch();
        vm.prank(sender);
        (bool accepted, bytes memory answer) = code.call(data);
        require(!accepted && keccak256(answer) == keccak256(error_), "not refused");
        nothingChanged();
    }

    function initialised() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Initializable.InvalidInitialization.selector);
    }

    function testRefusesASecondStart() external {
        address[4] memory senders = [UPGRADE_ADMIN, SETTINGS_ADMIN, DEPLOYER, STRANGER];
        for (uint256 i; i < 4; i++) {
            refuse(senders[i], startCall(), initialised());
        }
        runTo(Id.W1);
        refuse(STRANGER, startCall(), initialised());
        refuseUpgrade(address(second), startCall(), initialised());
        upgrade(address(second), "");
        refuse(STRANGER, startCall(), initialised());
        giveUpUpgrades();
        refuse(STRANGER, startCall(), initialised());
    }

    function testNoProxyWithoutAStart() external {
        expect(abi.encodeWithSelector(ERC1967Proxy.ERC1967ProxyUninitialized.selector));
        new ERC1967Proxy(vaultCode, "");
    }

    function testTheVaultHasNoProxyTypeItself() external {
        refuse(
            STRANGER,
            abi.encodeCall(UUPSUpgradeable.proxiableUUID, ()),
            abi.encodeWithSelector(UUPSUpgradeable.UUPSUnauthorizedCallContext.selector)
        );
    }

    /// @dev The call that comes with an upgrade is inside the upgrade.
    function testRefusesAnOperationWithinTheUpgrade() external {
        runTo(Id.AP1);
        vm.warp(timeOf(Id.W1));
        bytes[] memory calls = operations(VAULT);
        for (uint256 i; i < calls.length; i++) {
            refuseUpgrade(address(second), calls[i], reentrant());
        }
    }

    /// @dev USDC itself holds both admin roles and is named for both again, so only the guard can refuse it.
    function testRefusesAnUpgradeInsideATransfer() external {
        nameUpgradeAdmin(USDC);
        acceptUpgradeAdmin();
        nameUpgradeAdmin(USDC);
        nameAdmin(USDC);
        acceptAdmin();
        nameAdmin(USDC);
        runTo(Id.R2);
        bytes[] memory calls = operations(VAULT);
        calls[14] = upgradeCall(address(second), "");
        for (uint256 i = 5; i < calls.length; i++) {
            // Outside a transfer each one is accepted.
            uint256 start = vm.snapshotState();
            mustWork(USDC, calls[i]);
            vm.revertToState(start);
            this.insideTransfers(calls[i]);
            vm.revertToState(start);
        }
    }

    function insideTransfers(bytes calldata data) external {
        usdc.setCall(VAULT, data);
        vm.warp(timeOf(Id.D1));
        inside(Id.D1); // from the funder
        accept(Id.D2);
        accept(Id.AP1);
        vm.warp(timeOf(Id.W1));
        uint256 start = vm.snapshotState();
        inside(Id.P3); // to the owner
        vm.revertToState(start);
        // W1's state root depends on the time of D2.
    }

    function inside(Id id) internal {
        usdc.setMode(TestUsdc.Mode.CallBack, 0);
        accept(id);
        usdc.setMode(TestUsdc.Mode.Normal, 0);
        require(!usdc.callSucceeded(), "accepted inside a transfer");
        require(keccak256(usdc.callAnswer()) == keccak256(reentrant()), "another error");
    }

    function testUpgradeTakesNoEther() external {
        payable(UPGRADE_ADMIN).transfer(1 ether);
        vm.prank(UPGRADE_ADMIN);
        (bool accepted, bytes memory answer) =
            VAULT.call{value: 1}(upgradeCall(address(second), ""));
        require(!accepted, "accepted ether");
        require(bytes4(answer) == ERC1967Utils.ERC1967NonPayable.selector, "another error");
        (accepted,) = VAULT.call{value: 1}("");
        require(!accepted && VAULT.balance == 0, "ether");
        compare();
    }

    // ---------------------------------------------------------------------------------------------
    // The power to upgrade
    // ---------------------------------------------------------------------------------------------

    function testHandover() external {
        nameUpgradeAdmin(STRANGER);
        nameUpgradeAdmin(DESTINATION); // instead
        bytes memory acceptCall = abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ());
        refuse(STRANGER, acceptCall, notPending(STRANGER));
        nameUpgradeAdmin(address(0)); // takes the offer back
        refuse(DESTINATION, acceptCall, notPending(DESTINATION));
        nameUpgradeAdmin(DESTINATION);
        upgrade(address(second), ""); // still the old one, and the offer survives
        acceptUpgradeAdmin();
        refuse(DESTINATION, acceptCall, notPending(DESTINATION));
        refuse(UPGRADE_ADMIN, upgradeCall(address(third), ""), notUpgradeAdmin(UPGRADE_ADMIN));
        upgrade(address(third), "");
        setCap(5); // another role, not affected
        rebuild();
    }

    function testGivingUpUpgrades() external {
        runTo(Id.AP1);
        nameUpgradeAdmin(STRANGER);
        giveUpUpgrades();
        bytes memory acceptCall = abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ());
        refuse(STRANGER, acceptCall, notPending(STRANGER));
        address[4] memory callers = [UPGRADE_ADMIN, SETTINGS_ADMIN, STRANGER, PUBLISHER];
        for (uint256 i; i < 4; i++) {
            bytes memory error_ = notUpgradeAdmin(callers[i]);
            refuse(callers[i], upgradeCall(address(second), ""), error_);
            refuse(
                callers[i],
                abi.encodeCall(UpgradeableGaleonVault.nameUpgradeAdmin, (callers[i])),
                error_
            );
        }

        // Settings still change, their admin can still hand over, and every operation works.
        setMaxDeposit(50e6);
        setKey(bytes32(uint256(5)));
        setCap(CAP - 1);
        nameAdmin(DESTINATION);
        acceptAdmin();
        setCap(CAP);
        setPublisher(UPGRADE_ADMIN); // it is no admin any more
        setPublisher(address(0)); // the same as the upgrade admin now, and still allowed
        setPublisher(PUBLISHER);
        for (uint256 i = uint256(Id.W1); i < LINE; i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
        rebuild();
    }

    /// @dev Written by hand, next to the comparison with the model after every call.
    function testRolesAndUpgradesKeepDepositsAndOwners() external {
        runTo(Id.W3);
        nameAdmin(DESTINATION);
        nameUpgradeAdmin(STRANGER);
        keptDepositsAndOwners();
        acceptAdmin();
        keptDepositsAndOwners();
        acceptUpgradeAdmin();
        keptDepositsAndOwners();
        upgrade(address(second), "");
        keptDepositsAndOwners();
        giveUpUpgrades();
        keptDepositsAndOwners();
    }

    function keptDepositsAndOwners() internal view {
        eq(uint256(vm.load(VAULT, bytes32(uint256(52)))), 2, "deposit count");
        for (uint256 i; i < 2; i++) {
            Bindings.Registration memory m = registerCall(Id(i)).message;
            V.OwnerRecord memory record = vault.ownerRecord(m.owner);
            require(record.registered && record.viewingKey == m.viewingKey, "record");
            eq(record.nullifyingKeyHash, m.nullifyingKeyHash, "nullifying key");
            eq(record.authDigest, m.authDigest, "digest");
            eq(record.nonce, 1, "nonce");
        }
    }

    /// @dev The library's event comes first, then ours with both numbers and the same code.
    function testEventsOfAnUpgrade() external {
        vm.expectEmit(VAULT);
        emit IERC1967.Upgraded(address(third));
        vm.expectEmit(VAULT);
        emit U.CodeReleased(1, 3, address(third));
        vm.prank(UPGRADE_ADMIN);
        UpgradeableGaleonVault(VAULT).upgradeToAndCall(address(third), "");
    }
}
