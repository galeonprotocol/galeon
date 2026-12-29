// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-023
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE, IPoseidon2} from "../src/Poseidon.sol";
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
        eq(vault.deploymentBlock(), block.number, "block");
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
            address(settings.hash2),
            address(settings.hash3),
            address(settings.depositVerifier),
            address(settings.withdrawalVerifier),
            address(settings.publicReturnVerifier)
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

    function refuseSettings(GaleonVault.Settings memory wrong) internal {
        expect(abi.encodeWithSelector(GaleonVault.WrongSetting.selector));
        new GaleonVault(wrong);
    }

    function testWrongSettings() external {
        // Six settings that can't be zero, then the six that must be contracts.
        GaleonVault.Settings memory wrong = settings;
        wrong.cap = 0;
        refuseSettings(wrong);
        wrong.cap = 1 << 128;
        refuseSettings(wrong);
        wrong = settings;
        wrong.version = 0;
        refuseSettings(wrong);
        wrong = settings;
        wrong.configId = 0;
        refuseSettings(wrong);
        wrong = settings;
        wrong.approvalsPublisher = address(0);
        refuseSettings(wrong);
        wrong = settings;
        wrong.approvalsEncryptionKey = 0;
        refuseSettings(wrong);

        // Words 0, 6, 7, 8, 9 and 10 of the settings.
        uint256[6] memory contracts = [uint256(0), 6, 7, 8, 9, 10];
        for (uint256 i; i < contracts.length; i++) {
            bytes memory encoded = abi.encode(settings);
            uint256 position = 32 + contracts[i] * 32;
            assembly ("memory-safe") {
                mstore(add(encoded, position), 0xdead)
            }
            refuseSettings(abi.decode(encoded, (GaleonVault.Settings)));
        }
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
        new VaultHarness(settings);
    }
}
