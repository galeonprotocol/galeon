// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-051
pragma solidity 0.8.39;

import {ERC1967Utils} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Utils.sol";
import {Initializable} from "@openzeppelin/contracts/proxy/utils/Initializable.sol";
import {UUPSUpgradeable} from "@openzeppelin/contracts/proxy/utils/UUPSUpgradeable.sol";

import {Bindings} from "./Bindings.sol";
import {GaleonVault} from "./GaleonVault.sol";
import {IGaleonVault as V, IUpgradeableGaleonVault as U} from "./IGaleonVault.sol";

/// @title First Galeon test vault, with upgrades
/// @notice Test assets only. This is the code behind an `ERC1967Proxy`, whose address is the vault. The
/// upgrade admin can replace this code, so it could take all the money. It can give that power up for good.
///
/// By itself this contract is no vault: it can't be initialised, and it refuses every operation.
/// @dev An upgrade is refused if the new code has another fixed value, doesn't have a higher release number,
/// or changes what the vault stores. This stops mistakes, not a dishonest upgrade admin: new code can give
/// the right answers and do anything else. So a person must review each release, and also check that:
///
/// - no function changes the nullifying key of an owner, because another key gives the same note a second
///   nullifier, and it could be spent twice;
/// - new variables only come after the last one, as `abi/storage.txt` shows;
/// - no `transient` variable comes before `entered`: the old code sets that guard, and the new code reads it
///   in the same transaction;
/// - its own upgrade function works, with a rehearsal of two upgrades in a row. No later upgrade can repair
///   a broken one.
contract UpgradeableGaleonVault is GaleonVault, U, Initializable, UUPSUpgradeable {
    /// @dev In a slot of its own (ERC-7201). After the variables of `GaleonVault` it would move as soon as
    /// that contract gets a new one.
    /// @custom:storage-location erc7201:galeon.vault.upgrade
    struct UpgradeState {
        address admin;
        address pendingAdmin;
    }

    /// @dev What the vault stores or signs with, and no read of the app shows. An upgrade compares it word by
    /// word, so this struct never changes.
    struct Hidden {
        bytes32 signingDomain;
        uint256 depositCount;
        uint256[4] testRecords; // of `replacedAt`, `keysOf`, `commitments` and `spent`
    }

    bytes32 private constant UPGRADE_STATE_SLOT = keccak256(
        abi.encode(uint256(keccak256("galeon.vault.upgrade")) - 1)
    ) & ~bytes32(uint256(0xff));

    /// @dev What an upgrade must leave as it was: the selectors of thirteen reads, eight in the first word and
    /// five in the second. As constants they take much less code than an array.
    uint256 private constant READS_1 = (uint256(uint32(GaleonVault.fixedValues.selector)) << 224)
        | (uint256(uint32(V.deploymentBlock.selector)) << 192)
        | (uint256(uint32(V.summary.selector)) << 160)
        | (uint256(uint32(V.totalOwed.selector)) << 128) | (uint256(uint32(V.cap.selector)) << 96)
        | (uint256(uint32(V.maxDeposit.selector)) << 64)
        | (uint256(uint32(V.approvalsPublisher.selector)) << 32)
        | uint256(uint32(V.approvalsEncryptionKey.selector));
    uint256 private constant READS_2 = (uint256(uint32(V.settingsAdmin.selector)) << 224)
        | (uint256(uint32(V.pendingSettingsAdmin.selector)) << 192)
        | (uint256(uint32(U.upgradeAdmin.selector)) << 160)
        | (uint256(uint32(U.pendingUpgradeAdmin.selector)) << 128)
        | (uint256(uint32(UpgradeableGaleonVault.hiddenValues.selector)) << 96);

    error CallerNotUpgradeAdmin(address caller);

    /// @notice This address doesn't answer one of the reads that a vault with upgrades has. It is the
    /// vault's own address if that only shows after the switch.
    error NotAVault(address account);

    /// @param position The place in `Fixed` of the first value that differs, from zero.
    error FixedValueChanged(uint256 position);

    /// @notice After the switch, one of the values in `_picture` was another one, or the new code answers two
    /// release numbers: one directly and another as the code of the vault.
    error StateChanged();

    error ReleaseNotHigher(uint64 current, uint64 offered);

    constructor(Fixed memory values) GaleonVault(values) {
        _disableInitializers();
    }

    /// @notice Runs once, in the transaction that creates the proxy.
    function initialize(Start calldata first, address firstUpgradeAdmin) external initializer {
        if (firstUpgradeAdmin == address(0)) revert WrongSetting();
        _upgradeState().admin = firstUpgradeAdmin;
        emit U.UpgradeAdminChanged(address(0), firstUpgradeAdmin);
        _start(first);
        _writeTestRecords();
        emit U.CodeReleased(0, release(), implementation());
    }

    // ---------------------------------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------------------------------

    /// @dev Each release raises it.
    function release() public pure virtual returns (uint64) {
        return 1;
    }

    function implementation() public view returns (address) {
        return ERC1967Utils.getImplementation();
    }

    function upgradeAdmin() external view returns (address) {
        return _upgradeState().admin;
    }

    function pendingUpgradeAdmin() external view returns (address) {
        return _upgradeState().pendingAdmin;
    }

    /// @notice For the comparison of an upgrade. An app doesn't need it.
    function hiddenValues() external view returns (Hidden memory hidden) {
        hidden.signingDomain = Bindings.domainOf(_vaultId());
        hidden.depositCount = depositCount;
        uint256[4] memory records = hidden.testRecords;
        assembly ("memory-safe") {
            mstore(records, sload(replacedAt.slot))
            mstore(add(records, 0x20), sload(keysOf.slot))
            mstore(add(records, 0x40), sload(commitments.slot))
            mstore(add(records, 0x60), sload(spent.slot))
        }
    }

    /// @dev One value per map, so that an upgrade notices new code with two maps in each other's place. It is
    /// in the slot of the map itself. Solidity never uses that slot and puts every entry at a hash, so no key
    /// leads to it: no operation and no other read can meet it, whoever calls and whatever they send. The
    /// values are above any count or amount, so a map in the place of a counter shows too.
    function _writeTestRecords() private {
        assembly ("memory-safe") {
            sstore(replacedAt.slot, not(1))
            sstore(keysOf.slot, not(2))
            sstore(commitments.slot, not(3))
            sstore(spent.slot, not(4))
        }
    }

    // ---------------------------------------------------------------------------------------------
    // The power to upgrade
    // ---------------------------------------------------------------------------------------------

    /// @notice Offers the power to another account, which must accept it. Zero takes the offer back.
    function nameUpgradeAdmin(address pending) external nonReentrant {
        _requireUpgradeAdmin();
        _upgradeState().pendingAdmin = pending;
        emit U.UpgradeAdminNamed(msg.sender, pending);
    }

    function acceptUpgradeAdmin() external nonReentrant {
        UpgradeState storage state = _upgradeState();
        if (msg.sender != state.pendingAdmin) revert CallerNotPendingAdmin(msg.sender);
        if (msg.sender == approvalsPublisher) revert PublisherIsAdmin(msg.sender);
        emit U.UpgradeAdminChanged(state.admin, msg.sender);
        state.admin = msg.sender;
        state.pendingAdmin = address(0);
    }

    /// @notice Gives the power up for good. Nobody can upgrade the vault afterwards, and settings still
    /// change.
    /// @dev It also clears an admin who is waiting, or that one could still accept.
    function giveUpUpgrades() external nonReentrant {
        _requireUpgradeAdmin();
        emit U.UpgradeAdminChanged(msg.sender, address(0));
        delete _upgradeState().admin;
        delete _upgradeState().pendingAdmin;
    }

    function _requireUpgradeAdmin() private view {
        if (msg.sender != _upgradeState().admin) revert CallerNotUpgradeAdmin(msg.sender);
    }

    // ---------------------------------------------------------------------------------------------
    // Upgrade
    // ---------------------------------------------------------------------------------------------

    /// @notice Replaces the code of the vault, and then calls the new code with `data` unless it is empty.
    /// That call runs inside this operation, so it can't be to an operation of the vault.
    /// @dev The old code runs until the end. It compares the fixed values before the switch, which gives a
    /// clear error, and the whole picture before and after it. The second one reads through the proxy, so it
    /// shows what the new code finds in storage, for example after a variable has moved.
    function upgradeToAndCall(address newImplementation, bytes memory data)
        public
        payable
        virtual
        override
        nonReentrant
    {
        bytes32 before = _picture();
        super.upgradeToAndCall(newImplementation, data);
        uint64 offered = _higherRelease(address(this));
        if (_picture() != before || _higherRelease(newImplementation) != offered) {
            revert StateChanged();
        }
        emit U.CodeReleased(release(), offered, newImplementation);
    }

    /// @dev The library calls it before the switch. After it, the library checks the type of the proxy.
    function _authorizeUpgrade(address newImplementation) internal view virtual override {
        _requireUpgradeAdmin();
        bytes memory own = _ask(address(this), this.fixedValues.selector);
        bytes memory other = _ask(newImplementation, this.fixedValues.selector);
        if (other.length != own.length) revert NotAVault(newImplementation);
        for (uint256 i = 32; i <= own.length; i += 32) {
            bool same;
            assembly ("memory-safe") {
                same := eq(mload(add(own, i)), mload(add(other, i)))
            }
            if (!same) revert FixedValueChanged(i / 32 - 1);
        }
        _higherRelease(newImplementation);
    }

    /// @dev The release number that an address answers. It must be above the one of the code that is running
    /// this, which is still the old code after the switch.
    function _higherRelease(address account) private view returns (uint64 offered) {
        bytes memory answer = _ask(account, this.release.selector);
        if (answer.length != 32) revert NotAVault(account);
        offered = abi.decode(answer, (uint64));
        if (offered <= release()) revert ReleaseNotHigher(release(), offered);
    }

    function _ask(address account, bytes4 read) private view returns (bytes memory) {
        (bool success, bytes memory answer) = account.staticcall(abi.encodePacked(read));
        if (!success) revert NotAVault(account);
        return answer;
    }

    /// @dev The hash of all fixed values, the summary, the total owed, the settings, the admins and the hidden
    /// values, as anyone reads them.
    function _picture() private view returns (bytes32) {
        return _addReads(_addReads(0, READS_1), READS_2);
    }

    function _addReads(bytes32 hash, uint256 reads) private view returns (bytes32) {
        for (; reads != 0; reads <<= 32) {
            hash = keccak256(bytes.concat(hash, _ask(address(this), bytes4(bytes32(reads)))));
        }
        return hash;
    }

    // ---------------------------------------------------------------------------------------------
    // What the core asks
    // ---------------------------------------------------------------------------------------------

    /// @dev Only the proxy that runs this code is a vault. Without this, the code contract would accept a
    /// registration that is signed for its own address.
    function _requireVault() internal view override {
        _checkProxy();
    }

    function _isAdmin(address account) internal view override returns (bool) {
        return super._isAdmin(account) || account == _upgradeState().admin;
    }

    function _upgradeState() private pure returns (UpgradeState storage state) {
        bytes32 slot = UPGRADE_STATE_SLOT;
        assembly ("memory-safe") {
            state.slot := slot
        }
    }
}
