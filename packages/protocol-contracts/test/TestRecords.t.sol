// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-060
pragma solidity 0.8.39;

import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {FIELD_SIZE} from "../src/Poseidon.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {AdminCalls} from "./AdminCalls.sol";
import {CarelessRelease, SwappingRelease, ThirdRelease} from "./LaterReleases.sol";

/// @notice The hidden values that an upgrade compares. New code with two maps in each other's place, or with
/// another signing domain, is refused. And no operation or read of the app meets a test record.
contract TestRecordsTest is AdminCalls {
    // The maps, in the order of the test records.
    uint256 constant ROOTS = 0;
    uint256 constant OWNERS = 1;
    uint256 constant NOTES = 2;
    uint256 constant SPENT = 3;

    function hidden() internal view returns (UpgradeableGaleonVault.Hidden memory) {
        return UpgradeableGaleonVault(VAULT).hiddenValues();
    }

    function stateChanged() internal pure returns (bytes memory) {
        return abi.encodeWithSelector(UpgradeableGaleonVault.StateChanged.selector);
    }

    function testHiddenValues() external {
        runTo(Id.W3);
        bytes32 domain = keccak256(
            abi.encode(
                keccak256(
                    "EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"
                ),
                keccak256("Galeon"),
                keccak256("1"),
                CHAIN,
                VAULT
            )
        );
        UpgradeableGaleonVault.Hidden memory found = hidden();
        require(found.signingDomain == domain, "signing domain");
        eq(found.depositCount, 2, "deposit count");
        for (uint256 i; i < 4; i++) {
            eq(found.testRecords[i], type(uint256).max - 1 - i, "test record");
        }
    }

    // ---------------------------------------------------------------------------------------------
    // New code with something in another place
    // ---------------------------------------------------------------------------------------------

    /// @dev The third release with two slots exchanged wherever its code names them, as if its source had
    /// these two maps in the other order. Only the operand of PUSH1 changes, so nothing moves.
    function swapped(uint256 one, uint256 other) internal returns (address) {
        bytes memory code = type(ThirdRelease).creationCode;
        uint256 found;
        for (uint256 i; i < code.length; i++) {
            uint8 operation = uint8(code[i]);
            if (operation < 0x60 || operation > 0x7f) continue;
            uint256 operand = uint8(code[i + 1]);
            if (operation == 0x60 && (operand == one || operand == other)) {
                code[i + 1] = bytes1(uint8(operand == one ? other : one));
                found++;
            }
            i += operation - 0x5f;
            // The end of the code is data of the compiler, which can look like a PUSH.
            if (i + 1 >= code.length) break;
        }
        require(found > 3, "the slots weren't found");
        return deploy(bytes.concat(code, abi.encode(fixedValues)));
    }

    /// @dev Two real upgrades: first to code that doesn't compare after the switch, which then accepts
    /// `next`. It shows what `next` would do.
    function withoutComparison(address next) internal {
        address careless = address(new CarelessRelease(fixedValues));
        mustWork(UPGRADE_ADMIN, upgradeCall(careless, ""));
        mustWork(UPGRADE_ADMIN, upgradeCall(next, ""));
    }

    /// @dev Whether the vault still finds an entry that was written before.
    function finds(uint256 map) internal view returns (bool) {
        if (map == OWNERS) return vault.ownerRecord(OWNER_A).registered;
        if (map == NOTES) return vault.commitmentRecord(signals(Id.D1)[0]).issued;
        if (map == SPENT) return vault.isSpent(signals(Id.W1)[0]);
        return vault.rootRecord(V.Tree.State, withdrawCall(Id.W1).roots.state).known;
    }

    function testRefusesEachPairOfSwappedMaps() external {
        runTo(Id.W1);
        uint256 start = vm.snapshotState();
        bytes32 before = fingerprint(vault);
        for (uint256 i; i < 4; i++) {
            require(finds(i), "an entry of each map");
            for (uint256 j = i + 1; j < 4; j++) {
                (uint256 one,) = mapRecord(i);
                (uint256 other,) = mapRecord(j);
                address next = swapped(one, other);
                refuseUpgrade(next, "", stateChanged());

                // The two maps really are swapped, and nothing else is. No read of the app but those of the
                // records shows it.
                withoutComparison(next);
                for (uint256 k; k < 4; k++) {
                    require(finds(k) == (k != i && k != j), "another map");
                }
                require(fingerprint(vault) == before, "summary, total owed and balance");
                vm.revertToState(start);
            }
        }
        // The same code without a swap is accepted.
        upgrade(address(new ThirdRelease(fixedValues)), "");
    }

    /// @dev What the refusal prevents: note 1 is paid out twice, with the same real proof.
    function testSwappedMapsWouldUnspendANote() external {
        runTo(Id.W1);
        (uint256 notes,) = mapRecord(NOTES);
        (uint256 spent,) = mapRecord(SPENT);
        address next = swapped(notes, spent);
        refuse(Id.W1, abi.encodeWithSelector(V.NullifierAlreadySpent.selector, signals(Id.W1)[0]));
        refuseUpgrade(next, "", stateChanged());
        eq(usdc.balanceOf(DESTINATION), 30e6, "paid once");

        withoutComparison(next);
        (bool accepted,) = send(STRANGER, dataOf(Id.W1));
        require(accepted, "the attack doesn't work, so this test shows nothing");
        eq(usdc.balanceOf(DESTINATION), 60e6, "paid twice");
        eq(usdc.balanceOf(VAULT), 89e6, "from the money of others");
    }

    /// @dev A map in the place of the deposit count, and a counter in the place of the map.
    function testRefusesAMapInThePlaceOfACounter() external {
        runTo(Id.W1);
        for (uint256 i; i < 4; i++) {
            (uint256 map,) = mapRecord(i);
            refuseUpgrade(swapped(map, 52), "", stateChanged());
        }
    }

    uint256 constant FAR_SLOTS = 3;

    /// @dev The slots outside the first 65: both upgrade admins, and the library's number of the last start.
    /// ERC-7201 gives the first slot of each, for `galeon.vault.upgrade` and
    /// `openzeppelin.storage.Initializable`.
    function farSlot(uint256 which) internal pure returns (uint256) {
        string memory name =
            which < 2 ? "galeon.vault.upgrade" : "openzeppelin.storage.Initializable";
        uint256 hash = uint256(keccak256(abi.encode(uint256(keccak256(bytes(name))) - 1)));
        return (hash & ~uint256(0xff)) + (which == 1 ? 1 : 0);
    }

    /// @dev Each map in the place of each other stored slot, in a vault where every setting and admin is set,
    /// and in the place of the first free slot. The key isn't the value of a test record here.
    function testRefusesEachMapInThePlaceOfAnyOtherSlot() external {
        runTo(Id.W3);
        setMaxDeposit(30e6);
        nameAdmin(DESTINATION);
        nameUpgradeAdmin(FUNDER);
        eq(uint256(vm.load(VAULT, bytes32(farSlot(0)))), uint160(UPGRADE_ADMIN), "upgrade admin");
        eq(uint256(vm.load(VAULT, bytes32(farSlot(1)))), uint160(FUNDER), "pending upgrade admin");
        eq(uint256(vm.load(VAULT, bytes32(farSlot(2)))), 1, "started once");

        address next = address(new SwappingRelease(fixedValues));
        uint256 pairs;
        for (uint256 i; i < 4; i++) {
            (uint256 map,) = mapRecord(i);
            for (uint256 j; j < 66 + FAR_SLOTS; j++) {
                if (j == map) continue;
                this.refuseSwap(next, map, j < 66 ? j : farSlot(j - 66));
                pairs++;
            }
        }
        eq(pairs, 4 * 68, "pairs");
        // Two free slots may be exchanged, so nothing else refused the others.
        upgrade(next, abi.encodeCall(SwappingRelease.swap, (65, 66)));
    }

    /// @dev External, so that each run starts with empty memory.
    function refuseSwap(address next, uint256 one, uint256 other) external {
        refuseUpgrade(next, abi.encodeCall(SwappingRelease.swap, (one, other)), stateChanged());
    }

    /// @dev Version 2 of the signing domain, in the read and in every check of a signature.
    function testRefusesAnotherSigningDomain() external {
        runTo(Id.P1);
        bytes memory code = type(ThirdRelease).creationCode;
        bytes32 version = keccak256("1");
        bytes32 otherVersion = keccak256("2");
        uint256 found;
        for (uint256 i = 32; i <= code.length; i++) {
            assembly ("memory-safe") {
                if eq(mload(add(code, i)), version) {
                    mstore(add(code, i), otherVersion)
                    found := add(found, 1)
                }
            }
        }
        require(found != 0, "the version wasn't found");
        address next = deploy(bytes.concat(code, abi.encode(fixedValues)));
        refuseUpgrade(next, "", stateChanged());

        // A return that was signed before would stop working.
        vm.warp(timeOf(Id.P2));
        uint256 start = vm.snapshotState();
        withoutComparison(next);
        (bool accepted, bytes memory answer) = send(STRANGER, dataOf(Id.P2));
        require(!accepted && bytes4(answer) == V.InvalidSignature.selector, "still valid");
        vm.revertToState(start);
        accept(Id.P2);
    }

    // ---------------------------------------------------------------------------------------------
    // Nobody meets a test record
    // ---------------------------------------------------------------------------------------------

    /// @dev No slot of a map itself was read or written since `vm.record`.
    function untouched() internal {
        (bytes32[] memory reads, bytes32[] memory writes) = vm.accesses(VAULT);
        require(writes.length != 0 && reads.length > writes.length, "nothing was recorded");
        for (uint256 i; i < reads.length; i++) {
            uint256 slot = uint256(reads[i]);
            require(slot != 50 && slot != 56 && slot != 57 && slot != 58, "read");
        }
        for (uint256 i; i < writes.length; i++) {
            uint256 slot = uint256(writes[i]);
            require(slot != 50 && slot != 56 && slot != 57 && slot != 58, "written");
        }
    }

    /// @dev Every operation with real proofs, every setting and both handovers.
    function testNoAcceptedCallTouchesARecord() external {
        vm.record();
        runTo(Id.AP1);
        Id[3] memory branches = [Id.W5, Id.P3, Id.W4];
        for (uint256 i; i < 3; i++) {
            uint256 start = vm.snapshotState();
            vm.warp(timeOf(Id.W1));
            accept(branches[i]);
            vm.revertToState(start);
        }
        setCap(CAP - 1);
        setMaxDeposit(CAP - 2);
        setKey(bytes32(uint256(5)));
        setPublisher(STRANGER);
        nameAdmin(DESTINATION);
        acceptAdmin();
        nameUpgradeAdmin(DESTINATION);
        acceptUpgradeAdmin();
        for (uint256 i = uint256(Id.W1); i < LINE; i++) {
            vm.warp(timeOf(Id(i)));
            accept(Id(i));
        }
        giveUpUpgrades();
        untouched();
    }

    /// @dev Every number that has something to do with a record: the slots, the values, zero, and both sides
    /// of the field size.
    function numbers() internal pure returns (uint256[13] memory) {
        uint256 most = type(uint256).max;
        return [
            uint256(0),
            1,
            50,
            56,
            57,
            58,
            FIELD_SIZE - 1,
            FIELD_SIZE,
            most - 4,
            most - 3,
            most - 2,
            most - 1,
            most
        ];
    }

    /// @dev As an owner, note or nullifier, each number gets the answer that it would get without records,
    /// from every kind of caller: too large, not the owner's signature, not issued, or a wrong proof. None is
    /// already used, spent or registered.
    function testNoRefusedCallMeetsARecord() external {
        runTo(Id.AP1);
        uint256[13] memory all = numbers();
        address[7] memory callers =
            [STRANGER, OWNER_A, PUBLISHER, SETTINGS_ADMIN, UPGRADE_ADMIN, address(0), VAULT];
        vm.record();
        setKey(bytes32(uint256(5))); // so that something is written
        for (uint256 i; i < all.length; i++) {
            for (uint256 j; j < callers.length; j++) {
                this.tryNumber(all[i], callers[j]);
            }
        }
        untouched();
    }

    /// @dev External, so that each run starts with empty memory.
    function tryNumber(uint256 number, address caller) external {
        bytes memory tooLarge = abi.encodeWithSelector(V.NotBelowFieldSize.selector, number);
        bytes memory wrongProof = abi.encodeWithSelector(V.InvalidProof.selector);
        bytes memory expected = number < FIELD_SIZE ? wrongProof : tooLarge;

        RegisterCall memory r = registerCall(Id.R1);
        r.message.owner = address(uint160(number));
        refuse(caller, encode(r), abi.encodeWithSelector(V.InvalidSignature.selector));

        DepositCall memory d = depositCall(Id.D3);
        d.terms.funder = caller;
        d.terms.commitment = number;
        refuse(caller, encode(d), expected);

        WithdrawCall memory w = withdrawCall(Id.W1);
        w.nullifier = number;
        refuse(caller, encode(w), expected);
        w = withdrawCall(Id.W1);
        w.commitment = number;
        refuse(caller, encode(w), expected);

        ReturnCall memory p = returnCall(Id.P3);
        p.terms.owner = caller;
        p.nullifier = number;
        refuse(caller, encode(p), expected);
        p.nullifier = signals(Id.P3)[0];
        p.terms.commitment = number;
        if (number < FIELD_SIZE) {
            expected = abi.encodeWithSelector(V.CommitmentNotIssued.selector, number);
        }
        refuse(caller, encode(p), expected);
    }

    /// @dev Approved roots with these numbers, each one published and then replaced.
    function testApprovedRootsMeetNoRecord() external {
        uint256[13] memory all = numbers();
        vm.record();
        for (uint256 i; i < all.length; i++) {
            uint256 size = all[i] == 0 ? 0 : 1;
            (bool accepted,) = send(PUBLISHER, abi.encodeCall(V.publishApprovals, (all[i], size)));
            require(accepted == (all[i] < FIELD_SIZE), "approvals");
            if (accepted) followApprovals(all[i], size);
        }
        untouched();
    }

    /// @dev Every read of a map, for each number, before anything was written and in a vault in use.
    function testNoReadShowsARecord() external {
        nothingAt();
        runTo(Id.P2);
        vm.record();
        nothingAt();
        (bytes32[] memory reads,) = vm.accesses(VAULT);
        for (uint256 i; i < reads.length; i++) {
            uint256 slot = uint256(reads[i]);
            require(slot != 50 && slot != 56 && slot != 57 && slot != 58, "read");
        }
    }

    function nothingAt() internal view {
        uint256[13] memory all = numbers();
        for (uint256 i; i < all.length; i++) {
            uint256 number = all[i];
            require(!vault.isSpent(number), "spent");
            V.CommitmentRecord memory note = vault.commitmentRecord(number);
            require(!note.issued && !note.fromDeposit && note.value == 0, "issued");
            V.OwnerRecord memory owner = vault.ownerRecord(address(uint160(number)));
            require(!owner.registered && owner.viewingKey == 0 && owner.nonce == 0, "owner");
            require(owner.nullifyingKeyHash == 0 && owner.authDigest == 0, "keys");
            for (uint256 tree; tree < 3; tree++) {
                V.RootRecord memory root = vault.rootRecord(V.Tree(tree), number);
                require(!root.known && root.retiredAt == 0, "root");
            }
        }
    }
}
