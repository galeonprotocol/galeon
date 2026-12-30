// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-057
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {AdminCalls} from "./AdminCalls.sol";

/// @notice What each setting changes, who can change it, and what stays possible with every value. After
/// each call, accepted or refused, the whole state is compared with the model.
contract SettingsTest is AdminCalls {
    function tooHigh(uint256 value) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.SettingTooHigh.selector, value, CAP);
    }

    function notAdmin(address caller) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.CallerNotSettingsAdmin.selector, caller);
    }

    function notPending(address caller) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.CallerNotPendingAdmin.selector, caller);
    }

    function publisherIsAdmin(address account) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(GaleonVault.PublisherIsAdmin.selector, account);
    }

    function capExceeded(uint256 value, uint256 room) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(V.CapExceeded.selector, value, room);
    }

    function depositTooLarge(uint256 value, uint256 limit) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(V.DepositTooLarge.selector, value, limit);
    }

    /// @dev Runs a part of the main line.
    function runLine(Id first, Id last) internal {
        for (uint256 i = uint256(first); i <= uint256(last); i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
    }

    function onlyWrote(uint256 slot) internal {
        (, bytes32[] memory writes) = vm.accesses(VAULT);
        eq(writes.length, 1, "one write");
        eq(uint256(writes[0]), slot, "its slot");
    }

    // ---------------------------------------------------------------------------------------------
    // Each setter by itself
    // ---------------------------------------------------------------------------------------------

    function testEachSetterWritesItsOwnSlot() external {
        runTo(Id.AP1);
        vm.record();
        setCap(200e6);
        onlyWrote(59);
        vm.record();
        setMaxDeposit(60e6);
        onlyWrote(59); // shared with the cap, which `compare` has just read again
        vm.record();
        setPublisher(STRANGER);
        onlyWrote(60);
        vm.record();
        setKey(bytes32(uint256(5)));
        onlyWrote(61);
        vm.record();
        nameAdmin(DESTINATION);
        onlyWrote(63);
        rebuild();
    }

    function setters(uint256 value) internal pure returns (bytes[5] memory) {
        return [
            abi.encodeCall(GaleonVault.setCap, (value)),
            abi.encodeCall(GaleonVault.setMaxDeposit, (value)),
            abi.encodeCall(GaleonVault.setApprovalsPublisher, (address(uint160(value)))),
            abi.encodeCall(GaleonVault.setApprovalsEncryptionKey, (bytes32(value))),
            abi.encodeCall(GaleonVault.nameSettingsAdmin, (address(uint160(value))))
        ];
    }

    function testRefusesEveryOtherCaller() external {
        nameAdmin(DESTINATION);
        address[10] memory callers = [
            UPGRADE_ADMIN,
            PUBLISHER,
            DEPLOYER,
            OWNER_A,
            FUNDER,
            STRANGER,
            DESTINATION, // named, but it hasn't accepted
            USDC,
            VAULT,
            address(this)
        ];
        bytes[5] memory calls = setters(5);
        for (uint256 i; i < callers.length; i++) {
            for (uint256 j; j < calls.length; j++) {
                refuse(callers[i], calls[j], notAdmin(callers[i]));
            }
            if (callers[i] == DESTINATION) continue;
            refuse(
                callers[i],
                abi.encodeCall(GaleonVault.acceptSettingsAdmin, ()),
                notPending(callers[i])
            );
        }
    }

    function testLimits() external {
        uint256[4] memory values = [CAP + 1, 1 << 128, (1 << 128) + 5, type(uint256).max];
        for (uint256 i; i < 4; i++) {
            refuse(
                SETTINGS_ADMIN, abi.encodeCall(GaleonVault.setCap, (values[i])), tooHigh(values[i])
            );
            refuse(
                SETTINGS_ADMIN,
                abi.encodeCall(GaleonVault.setMaxDeposit, (values[i])),
                tooHigh(values[i])
            );
        }
        refuse(
            SETTINGS_ADMIN,
            abi.encodeCall(GaleonVault.setApprovalsEncryptionKey, (0)),
            abi.encodeWithSelector(GaleonVault.ZeroEncryptionKey.selector)
        );
        setCap(0);
        setMaxDeposit(0);
        setCap(CAP);
        setMaxDeposit(CAP);
    }

    /// @dev Sending a transaction twice does no harm, and each one sends its event.
    function testTheSameValueAgain() external {
        setCap(model.cap);
        setMaxDeposit(model.maxDeposit);
        setPublisher(model.publisher);
        setKey(model.key);
        setPublisher(address(0));
        setPublisher(address(0));
        nameAdmin(DESTINATION);
        nameAdmin(DESTINATION);
        rebuild();
    }

    // ---------------------------------------------------------------------------------------------
    // The cap and the largest deposit
    // ---------------------------------------------------------------------------------------------

    /// @dev 150 are owed. Only deposits notice the cap, whatever its value.
    function testCapBelowWhatIsOwed() external {
        runTo(Id.AP1);
        uint256[3] memory caps = [uint256(0), 1, 150e6 - 1];
        for (uint256 i; i < 3; i++) {
            setCap(caps[i]);
            refuse(Id.D3, capExceeded(20e6, 0));
        }
        setCap(150e6);
        refuse(Id.D3, capExceeded(20e6, 0));
        setCap(170e6 - 1);
        refuse(Id.D3, capExceeded(20e6, 20e6 - 1));

        setCap(1);
        runLine(Id.W1, Id.W3); // a withdrawal, a private payment and one more withdrawal
        vm.warp(timeOf(Id.D3));
        refuse(Id.D3, capExceeded(20e6, 0));
        // The proof that was refused works once the cap fits: 69.5 are owed.
        setCap(89.5e6);
        accept(Id.D3);
        setCap(0);
        runLine(Id.P1, Id.P2); // both public returns
        eq(vault.totalOwed(), 0, "everything is paid out");
        rebuild();
    }

    function testLargestDeposit() external {
        runTo(Id.R2);
        vm.warp(timeOf(Id.D1));
        setMaxDeposit(100e6 - 1);
        refuse(Id.D1, depositTooLarge(100e6, 100e6 - 1));
        setCap(1);
        refuse(Id.D1, depositTooLarge(100e6, 100e6 - 1)); // before the cap
        setMaxDeposit(100e6);
        refuse(Id.D1, capExceeded(100e6, 1));
        setCap(CAP);
        accept(Id.D1);
        setMaxDeposit(50e6);
        runLine(Id.D2, Id.AP1);
        setMaxDeposit(0);
        runLine(Id.W1, Id.W3); // nothing else has this limit
        vm.warp(timeOf(Id.D3));
        refuse(Id.D3, depositTooLarge(20e6, 0));
        setMaxDeposit(CAP);
        runLine(Id.D3, Id.P1);
        setMaxDeposit(0);
        runLine(Id.P2, Id.P2);
        rebuild();
    }

    // ---------------------------------------------------------------------------------------------
    // The publisher and the key
    // ---------------------------------------------------------------------------------------------

    function testPublisher() external {
        runTo(Id.AP1);
        bytes memory publish = abi.encodeCall(V.publishApprovals, (77, 3));
        setPublisher(address(0));
        refuse(PUBLISHER, publish, abi.encodeWithSelector(V.CallerNotPublisher.selector, PUBLISHER));
        eq(vault.summary().approved.root, approvedRootOf(), "the root stays");
        vm.warp(timeOf(Id.W1));
        accept(Id.W1);

        setPublisher(STRANGER);
        refuse(PUBLISHER, publish, abi.encodeWithSelector(V.CallerNotPublisher.selector, PUBLISHER));
        // Taking a root back stops withdrawals. The next test shows that public returns still work.
        takeRootBack();
        vm.warp(timeOf(Id.W2));
        refuse(Id.W2, abi.encodeWithSelector(V.NothingApproved.selector));
        refuse(Id.W4, abi.encodeWithSelector(V.NothingApproved.selector));
        rebuild();
    }

    function takeRootBack() internal {
        (bool accepted,) = send(STRANGER, abi.encodeCall(V.publishApprovals, (0, 0)));
        require(accepted, "publisher");
        followApprovals(0, 0);
    }

    function testReturnWithoutApprovals() external {
        runTo(Id.AP1);
        setPublisher(STRANGER);
        takeRootBack();
        setPublisher(address(0));
        vm.warp(timeOf(Id.W1));
        accept(Id.P3);
        eq(usdc.balanceOf(OWNER_A), 100e6, "paid");
        rebuild();
    }

    /// @dev The vault can't open a record, so a deposit made for the old key is still accepted.
    function testEncryptionKey() external {
        runTo(Id.R2);
        setKey(bytes32(uint256(5)));
        runLine(Id.D1, Id.D2);
        setKey(bytes32(type(uint256).max));
        runLine(Id.AP1, Id.P2);
        rebuild();
    }

    /// @dev When a publisher is named, and when either admin accepts.
    function testThePublisherIsNoAdmin() external {
        address[2] memory admins = [SETTINGS_ADMIN, UPGRADE_ADMIN];
        for (uint256 i; i < 2; i++) {
            refuse(
                SETTINGS_ADMIN,
                abi.encodeCall(GaleonVault.setApprovalsPublisher, (admins[i])),
                publisherIsAdmin(admins[i])
            );
        }
        nameAdmin(PUBLISHER);
        nameUpgradeAdmin(PUBLISHER);
        bytes memory acceptCall = abi.encodeCall(GaleonVault.acceptSettingsAdmin, ());
        bytes memory acceptUpgradeCall =
            abi.encodeCall(UpgradeableGaleonVault.acceptUpgradeAdmin, ());
        refuse(PUBLISHER, acceptCall, publisherIsAdmin(PUBLISHER));
        refuse(PUBLISHER, acceptUpgradeCall, publisherIsAdmin(PUBLISHER));
        setPublisher(STRANGER);
        acceptAdmin();
        acceptUpgradeAdmin(); // one account may have both admin roles
        refuse(
            PUBLISHER,
            abi.encodeCall(GaleonVault.setApprovalsPublisher, (PUBLISHER)),
            publisherIsAdmin(PUBLISHER)
        );
        setPublisher(SETTINGS_ADMIN); // it is no admin any more
        rebuild();
    }

    // ---------------------------------------------------------------------------------------------
    // Handover
    // ---------------------------------------------------------------------------------------------

    function testHandover() external {
        runTo(Id.D1);
        bytes memory acceptCall = abi.encodeCall(GaleonVault.acceptSettingsAdmin, ());
        nameAdmin(STRANGER);
        nameAdmin(DESTINATION); // instead
        refuse(STRANGER, acceptCall, notPending(STRANGER));
        nameAdmin(address(0)); // takes the offer back
        refuse(DESTINATION, acceptCall, notPending(DESTINATION));
        nameAdmin(DESTINATION);
        setCap(300e6); // still the old one
        acceptAdmin();
        refuse(DESTINATION, acceptCall, notPending(DESTINATION));
        refuse(SETTINGS_ADMIN, abi.encodeCall(GaleonVault.setCap, (5)), notAdmin(SETTINGS_ADMIN));
        setCap(400e6);
        runLine(Id.D2, Id.P2);
        rebuild();
    }

    /// @dev Every setting changes between the calls of the main line, and the events alone give them back.
    function testHistory() external {
        for (uint256 i; i < LINE; i++) {
            setCap(CAP - i);
            setMaxDeposit(CAP - 2 * i);
            setKey(bytes32(i + 1));
            nameAdmin(address(uint160(1000 + i)));
            acceptAdmin();
            nameUpgradeAdmin(address(uint160(2000 + i)));
            acceptUpgradeAdmin();
            setPublisher(STRANGER);
            setPublisher(PUBLISHER);
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
        rebuild();
    }
}
