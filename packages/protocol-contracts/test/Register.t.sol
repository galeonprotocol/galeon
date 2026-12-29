// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-023
pragma solidity 0.8.39;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {Bindings} from "../src/Bindings.sol";
import {FixedGaleonVault} from "../src/FixedGaleonVault.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE, IPoseidon2} from "../src/Poseidon.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {VaultBase, VaultHarness} from "./VaultBase.sol";

/// @notice The settings and reads of a new vault, and registrations.
contract RegisterTest is VaultBase {
    bytes32 constant VIEWING_KEY =
        0xabababababababababababababababababababababababababababababababab;

    function message() internal pure returns (Bindings.Registration memory) {
        return Bindings.Registration({
            keystore: VAULT,
            owner: OWNER_A,
            nullifyingKeyHash: 1111,
            authDigest: 2222,
            viewingKey: VIEWING_KEY,
            nonce: 0,
            deadline: START + 1 hours
        });
    }

    function signed(uint32 account, Bindings.Registration memory m)
        internal
        view
        returns (bytes memory)
    {
        return signDigest(account, Bindings.registerDigest(vaultId(m.keystore), m));
    }

    function send(Bindings.Registration memory m, bytes memory signature) internal {
        GaleonVault(m.keystore)
            .register(
                m.owner,
                m.nullifyingKeyHash,
                m.authDigest,
                m.viewingKey,
                m.nonce,
                m.deadline,
                signature
            );
    }

    /// @dev The owner signs, so only the one thing under test is wrong.
    function refuse(Bindings.Registration memory m, bytes memory error_) internal {
        bytes memory signature = signed(A, m);
        bytes32 before = fingerprint(GaleonVault(m.keystore));
        watch();
        expect(error_);
        send(m, signature);
        nothingChanged();
        require(fingerprint(GaleonVault(m.keystore)) == before, "something changed");
    }

    // ---------------------------------------------------------------------------------------------
    // A new vault
    // ---------------------------------------------------------------------------------------------

    function testSettings() external view {
        require(vault.token() == USDC && vault.keystore() == VAULT, "addresses");
        require(vault.adapter() == address(0), "adapter");
        require(vault.approvalsPublisher() == PUBLISHER, "publisher");
        require(vault.approvalsEncryptionKey() == APPROVALS_KEY, "encryption key");
        require(vault.configId() == CONFIG_ID, "configId");
        eq(vault.version(), 1, "version");
        eq(vault.cap(), CAP, "cap");
        eq(vault.maxDeposit(), CAP, "largest deposit");
        eq(vault.settingsMax(), CAP, "maximum");
        eq(vault.deploymentBlock(), block.number, "block");
        require(vault.settingsAdmin() == SETTINGS_ADMIN, "settings admin");
        require(vault.pendingSettingsAdmin() == address(0), "nobody waits");
        UpgradeableGaleonVault upgradeable = UpgradeableGaleonVault(VAULT);
        require(upgradeable.upgradeAdmin() == UPGRADE_ADMIN, "upgrade admin");
        require(upgradeable.pendingUpgradeAdmin() == address(0), "nobody waits for it either");
        require(upgradeable.implementation() == vaultCode, "code");
        eq(upgradeable.release(), 1, "release");
    }

    /// @dev The first five contracts that the deployer creates, each with its own code.
    function testTheFiveContracts() external view {
        address[5] memory found = [
            vault.hash2(),
            vault.hash3(),
            vault.depositVerifier(),
            vault.withdrawalVerifier(),
            vault.publicReturnVerifier()
        ];
        address[5] memory expected = [
            address(fixedValues.hash2),
            address(fixedValues.hash3),
            address(fixedValues.depositVerifier),
            address(fixedValues.withdrawalVerifier),
            address(fixedValues.publicReturnVerifier)
        ];
        for (uint256 i; i < 5; i++) {
            require(found[i] == expected[i], "address");
            require(found[i] == vm.computeCreateAddress(DEPLOYER, i), "created");
            for (uint256 j; j < i; j++) {
                require(found[i] != found[j], "the same address twice");
                require(found[i].codehash != found[j].codehash, "the same code twice");
            }
        }
    }

    function testEmptyReads() external view {
        V.Summary memory empty;
        require(keccak256(abi.encode(vault.summary())) == keccak256(abi.encode(empty)), "summary");
        eq(vault.totalOwed(), 0, "owed");
        V.OwnerRecord memory owner;
        require(
            keccak256(abi.encode(vault.ownerRecord(OWNER_A))) == keccak256(abi.encode(owner)),
            "owner"
        );
        uint256[4] memory values = [0, 1, FIELD_SIZE, type(uint256).max];
        for (uint256 i; i < values.length; i++) {
            require(!vault.isSpent(values[i]), "spent");
            V.CommitmentRecord memory record = vault.commitmentRecord(values[i]);
            require(!record.issued && !record.fromDeposit && record.value == 0, "issued");
            for (uint256 tree; tree < 3; tree++) {
                V.RootRecord memory root = vault.rootRecord(V.Tree(tree), values[i]);
                require(!root.known && root.retiredAt == 0, "root");
            }
        }
    }

    function refuseFixed(GaleonVault.Fixed memory wrong) internal {
        expect(abi.encodeWithSelector(GaleonVault.WrongSetting.selector));
        new UpgradeableGaleonVault(wrong);
    }

    function testWrongFixedValues() external {
        // Three values that can't be zero, then the six that must be contracts.
        GaleonVault.Fixed memory wrong = fixedValues;
        wrong.settingsMax = 0;
        refuseFixed(wrong);
        wrong.settingsMax = 1 << 128;
        refuseFixed(wrong);
        wrong = fixedValues;
        wrong.version = 0;
        refuseFixed(wrong);
        wrong = fixedValues;
        wrong.configId = 0;
        refuseFixed(wrong);

        // Words 0, 4, 5, 6, 7 and 8 of the fixed values.
        uint256[6] memory contracts = [uint256(0), 4, 5, 6, 7, 8];
        for (uint256 i; i < contracts.length; i++) {
            bytes memory encoded = abi.encode(fixedValues);
            uint256 position = 32 + contracts[i] * 32;
            assembly ("memory-safe") {
                mstore(add(encoded, position), 0xdead)
            }
            refuseFixed(abi.decode(encoded, (GaleonVault.Fixed)));
        }
        // The largest maximum itself is accepted.
        wrong = fixedValues;
        wrong.settingsMax = (1 << 128) - 1;
        new UpgradeableGaleonVault(wrong);
    }

    function start(GaleonVault.Start memory first, address upgradeAdmin)
        internal
        returns (UpgradeableGaleonVault)
    {
        bytes memory data = abi.encodeCall(UpgradeableGaleonVault.initialize, (first, upgradeAdmin));
        return UpgradeableGaleonVault(address(new ERC1967Proxy(vaultCode, data)));
    }

    /// @dev Both kinds of vault refuse them.
    function refuseFirst(GaleonVault.Start memory first, bytes memory error_) internal {
        expect(error_);
        this.startOutside(first, UPGRADE_ADMIN);
        expect(error_);
        new FixedGaleonVault(fixedValues, first);
    }

    function startOutside(GaleonVault.Start calldata first, address upgradeAdmin) external {
        start(first, upgradeAdmin);
    }

    function testWrongFirstSettings() external {
        GaleonVault.Start memory first = firstSettings;
        first.cap = CAP + 1;
        bytes4 tooHigh = GaleonVault.SettingTooHigh.selector;
        refuseFirst(first, abi.encodeWithSelector(tooHigh, CAP + 1, CAP));
        first = firstSettings;
        first.maxDeposit = CAP + 1;
        refuseFirst(first, abi.encodeWithSelector(tooHigh, CAP + 1, CAP));
        first = firstSettings;
        first.approvalsEncryptionKey = 0;
        refuseFirst(first, abi.encodeWithSelector(GaleonVault.ZeroEncryptionKey.selector));
        first = firstSettings;
        first.settingsAdmin = address(0);
        refuseFirst(first, abi.encodeWithSelector(GaleonVault.WrongSetting.selector));
        first = firstSettings;
        first.approvalsPublisher = SETTINGS_ADMIN;
        bytes4 same = GaleonVault.PublisherIsAdmin.selector;
        refuseFirst(first, abi.encodeWithSelector(same, SETTINGS_ADMIN));

        first.approvalsPublisher = UPGRADE_ADMIN;
        expect(abi.encodeWithSelector(same, UPGRADE_ADMIN));
        this.startOutside(first, UPGRADE_ADMIN);
        expect(abi.encodeWithSelector(GaleonVault.WrongSetting.selector));
        this.startOutside(firstSettings, address(0));
    }

    /// @dev One account may have both admin roles. The cap, the largest deposit and the publisher may be zero.
    function testZeroFirstSettings() external {
        GaleonVault.Start memory first = firstSettings;
        (first.cap, first.maxDeposit, first.approvalsPublisher) = (0, 0, address(0));
        UpgradeableGaleonVault other = start(first, SETTINGS_ADMIN);
        eq(other.cap() + other.maxDeposit(), 0, "zero");
        require(other.approvalsPublisher() == address(0), "publisher");
        require(other.settingsAdmin() == other.upgradeAdmin(), "one account");
        expect(abi.encodeWithSelector(V.CallerNotPublisher.selector, address(this)));
        other.publishApprovals(1, 1);
    }

    // ---------------------------------------------------------------------------------------------
    // Accepted
    // ---------------------------------------------------------------------------------------------

    function testRegister() external {
        Bindings.Registration memory m = message();
        bytes memory signature = signed(A, m);
        uint256 leaf = hash3.poseidon([uint256(uint160(OWNER_A)), 1111, 2222]);

        vm.expectEmit(VAULT);
        emit V.RootPublished(V.Tree.Keystore, leaf, 1, START);
        vm.expectEmit(VAULT);
        emit V.KeysRegistered(0, OWNER_A, 1111, 2222, VIEWING_KEY, 0);
        // Anyone may send it.
        vm.prank(STRANGER);
        send(m, signature);

        V.OwnerRecord memory record = vault.ownerRecord(OWNER_A);
        require(record.registered && record.viewingKey == VIEWING_KEY, "record");
        eq(record.nullifyingKeyHash, 1111, "nullifying key");
        eq(record.authDigest, 2222, "digest");
        eq(record.nonce, 1, "nonce");
        V.Summary memory summary = vault.summary();
        eq(summary.keystore.root, leaf, "root");
        eq(summary.keystore.size, 1, "size");
        eq(summary.state.size + summary.spentCount, 0, "nothing else");
        require(vault.rootRecord(V.Tree.Keystore, leaf).known, "known root");
    }

    function testSecondOwner() external {
        Bindings.Registration memory m = message();
        send(m, signed(A, m));
        m.owner = OWNER_B;
        m.nullifyingKeyHash = 3333;
        bytes memory signature = signed(B, m);
        vm.expectEmit(VAULT);
        emit V.RootPublished(
            V.Tree.Keystore,
            hash2.poseidon(
                [
                    hash3.poseidon([uint256(uint160(OWNER_A)), 1111, 2222]),
                    hash3.poseidon([uint256(uint160(OWNER_B)), 3333, 2222])
                ]
            ),
            2,
            START
        );
        vm.expectEmit(VAULT);
        emit V.KeysRegistered(1, OWNER_B, 3333, 2222, VIEWING_KEY, 1);
        send(m, signature);
    }

    /// @dev A viewing key is raw bytes, so it may be at or above the field size.
    function testLargestValues() external {
        Bindings.Registration memory m = message();
        m.nullifyingKeyHash = FIELD_SIZE - 1;
        m.authDigest = FIELD_SIZE - 1;
        m.viewingKey = bytes32(type(uint256).max);
        m.deadline = FIELD_SIZE - 1;
        send(m, signed(A, m));
        require(vault.ownerRecord(OWNER_A).viewingKey == m.viewingKey, "viewing key");
    }

    function testLastSecond() external {
        Bindings.Registration memory m = message();
        bytes memory signature = signed(A, m);
        vm.warp(m.deadline - 1);
        send(m, signature);
    }

    // ---------------------------------------------------------------------------------------------
    // Refused
    // ---------------------------------------------------------------------------------------------

    function testRefusesNumbersAtTheFieldSize() external {
        uint256[2] memory values = [FIELD_SIZE, type(uint256).max];
        for (uint256 i; i < 2; i++) {
            bytes memory error_ = abi.encodeWithSelector(V.NotBelowFieldSize.selector, values[i]);
            Bindings.Registration memory m = message();
            m.nullifyingKeyHash = values[i];
            refuse(m, error_);
            m = message();
            m.authDigest = values[i];
            refuse(m, error_);
            m = message();
            m.nonce = values[i];
            refuse(m, error_);
            m = message();
            m.deadline = values[i];
            refuse(m, error_);
        }
    }

    function testRefusesZeroViewingKey() external {
        Bindings.Registration memory m = message();
        m.viewingKey = 0;
        refuse(m, abi.encodeWithSelector(V.ZeroViewingKey.selector));
        m.viewingKey = bytes32(uint256(1));
        send(m, signed(A, m));
    }

    function testRefusesARegisteredOwner() external {
        Bindings.Registration memory m = message();
        send(m, signed(A, m));
        bytes memory error_ = abi.encodeWithSelector(V.OwnerAlreadyRegistered.selector, OWNER_A);
        refuse(m, error_);
        // Also with other keys and the next nonce, and after the deadline: this one is final.
        m.nullifyingKeyHash = 5;
        m.nonce = 1;
        refuse(m, error_);
        vm.warp(m.deadline);
        refuse(m, error_);
    }

    function testRefusesAtTheDeadline() external {
        Bindings.Registration memory m = message();
        bytes memory error_ = abi.encodeWithSelector(V.DeadlinePassed.selector, m.deadline);
        vm.warp(m.deadline);
        refuse(m, error_);
        vm.warp(m.deadline + 1);
        refuse(m, error_);
    }

    function testRefusesAnotherNonce() external {
        Bindings.Registration memory m = message();
        m.nonce = 1;
        refuse(m, abi.encodeWithSelector(V.WrongNonce.selector, 1, 0));
    }

    function refuseSignature(Bindings.Registration memory m, bytes memory signature) internal {
        watch();
        expect(abi.encodeWithSelector(V.InvalidSignature.selector));
        send(m, signature);
        nothingChanged();
    }

    function testRefusesOtherSignatures() external {
        Bindings.Registration memory m = message();
        bytes memory real = signed(A, m);
        refuseSignature(m, signed(B, m));
        refuseSignature(m, "");
        refuseSignature(m, bytes.concat(real, hex"00"));

        // The real signature with one field changed. The keystore has its own case below.
        for (uint256 i = 1; i < 7; i++) {
            if (i == 5) continue; // another nonce never gets to the signature
            bytes memory encoded = abi.encode(m);
            encoded[i * 32 + 31] ^= 0x01;
            refuseSignature(abi.decode(encoded, (Bindings.Registration)), real);
        }

        // Signed for another vault, chain or configuration.
        Bindings.VaultId memory id = vaultId(address(usdc));
        refuseSignature(m, signDigest(A, Bindings.registerDigest(id, m)));
        id = vaultId(VAULT);
        id.chainId = 1;
        refuseSignature(m, signDigest(A, Bindings.registerDigest(id, m)));
        id = vaultId(VAULT);
        id.configId = bytes32(uint256(1));
        refuseSignature(m, signDigest(A, Bindings.registerDigest(id, m)));
        Bindings.Registration memory other = message();
        other.keystore = address(usdc);
        refuseSignature(m, signDigest(A, Bindings.registerDigest(vaultId(VAULT), other)));

        // The chain changes under the same vault.
        vm.chainId(1);
        refuseSignature(m, real);
        vm.chainId(CHAIN);
        send(m, real);
    }

    function testRefusesTheZeroOwner() external {
        Bindings.Registration memory m = message();
        m.owner = address(0);
        refuseSignature(m, signed(A, m));
        refuseSignature(m, new bytes(65));
    }

    function testRefusesInAFullKeystore() external {
        VaultHarness full = newHarness();
        Bindings.Registration memory m = message();
        m.keystore = address(full);
        full.setSize(V.Tree.Keystore, 2 ** 18);
        refuse(m, abi.encodeWithSelector(V.KeystoreFull.selector));
        require(!full.ownerRecord(OWNER_A).registered, "stored");
        full.setSize(V.Tree.Keystore, 2 ** 18 - 1);
        send(m, signed(A, m));
    }

    function testRefusesInsideAnotherOperation() external {
        VaultHarness target = newHarness();
        Bindings.Registration memory m = message();
        m.keystore = address(target);
        bytes memory data = abi.encodeCall(
            target.register,
            (
                m.owner,
                m.nullifyingKeyHash,
                m.authDigest,
                m.viewingKey,
                m.nonce,
                m.deadline,
                signed(A, m)
            )
        );
        this.insideThenAfter(target, data);
        require(target.ownerRecord(OWNER_A).registered, "stored");
    }

    /// @dev Foundry runs each direct call of a test as its own transaction, which would release the guard
    /// by itself. Everything in here is one transaction.
    function insideThenAfter(VaultHarness target, bytes calldata data) external {
        bytes memory answer = target.callInside(data);
        require(bytes4(answer) == GaleonVault.ReentrantCall.selector, "ran inside");
        // It works again once the operation around it has ended.
        (bool accepted,) = address(target).call(data);
        require(accepted, "still locked");
    }

    /// @dev The field size comes before every other check, so the answer is the same whatever else is
    /// wrong.
    function testFieldSizeComesFirst() external {
        for (uint256 i; i < 4; i++) {
            Bindings.Registration memory m = message();
            m.viewingKey = 0;
            if (i == 0) m.nullifyingKeyHash = FIELD_SIZE;
            if (i == 1) m.authDigest = FIELD_SIZE;
            if (i == 2) m.nonce = FIELD_SIZE;
            if (i == 3) m.deadline = FIELD_SIZE;
            refuse(m, abi.encodeWithSelector(V.NotBelowFieldSize.selector, FIELD_SIZE));
        }
    }

    function testHarnessOnlyDeploysLocally() external {
        vm.chainId(84532);
        vm.expectRevert(bytes("tests only"));
        new VaultHarness(fixedValues);
    }
}
