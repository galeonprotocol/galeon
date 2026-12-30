// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-055
pragma solidity 0.8.39;

import {UUPSUpgradeable} from "@openzeppelin/contracts/proxy/utils/UUPSUpgradeable.sol";

import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {TestUsdc} from "./TestUsdc.sol";

// Code that a vault could be upgraded to: good releases first, then each kind of bad one. For tests only.

/// @notice A good release with one more variable.
contract SecondRelease is UpgradeableGaleonVault {
    uint256 public added; // slot 65

    constructor(Fixed memory values) UpgradeableGaleonVault(values) {
        require(block.chainid == 31337, "tests only");
    }

    function release() public pure virtual override returns (uint64) {
        return 2;
    }

    function setAdded(uint256 value) external {
        added = value;
    }
}

contract ThirdRelease is SecondRelease {
    constructor(Fixed memory values) SecondRelease(values) {}

    function release() public pure virtual override returns (uint64) {
        return 3;
    }
}

contract FourthRelease is ThirdRelease {
    constructor(Fixed memory values) ThirdRelease(values) {}

    function release() public pure virtual override returns (uint64) {
        return 4;
    }
}

/// @notice A good release with new variables, new maps and a new operation, which also reads an old map. Its
/// call that comes with the upgrade gives each new map a test record. It comes after the first release, not
/// after `SecondRelease`, whose variable is in the same slot.
contract MarkingRelease is UpgradeableGaleonVault {
    struct Mark {
        uint128 value;
        address by;
    }

    uint256 public markCount; // slot 65
    mapping(address account => uint256) public marksOf; // slot 66
    mapping(uint256 commitment => Mark) public marks; // slot 67
    bytes32 public title; // slot 68
    bool private transient marking; // after `entered`

    constructor(Fixed memory values) UpgradeableGaleonVault(values) {
        require(block.chainid == 31337, "tests only");
    }

    function release() public pure virtual override returns (uint64) {
        return 2;
    }

    function startMarks(bytes32 first) external reinitializer(2) {
        title = first;
        assembly ("memory-safe") {
            sstore(marksOf.slot, not(5))
            sstore(marks.slot, not(6))
        }
    }

    /// @dev Marks a note that the vault has issued, once.
    function mark(uint256 commitment) external nonReentrant {
        require(!marking, "marking");
        marking = true;
        require(commitments[commitment].issued && marks[commitment].by == address(0), "note");
        marks[commitment] = Mark(commitments[commitment].value, msg.sender);
        marksOf[msg.sender]++;
        markCount++;
        marking = false;
    }

    function newTestRecords() external view returns (uint256 ofAccounts, uint256 ofNotes) {
        assembly ("memory-safe") {
            ofAccounts := sload(marksOf.slot)
            ofNotes := sload(marks.slot)
        }
    }
}

/// @notice The release after it, with one more map, a list and an operation. It keeps everything else.
contract VotingRelease is MarkingRelease {
    mapping(uint256 commitment => mapping(address account => bool)) public votes; // slot 69
    uint256[] public voted; // slot 70

    constructor(Fixed memory values) MarkingRelease(values) {}

    function release() public pure override returns (uint64) {
        return 3;
    }

    function vote(uint256 commitment) external nonReentrant {
        require(marks[commitment].by != address(0), "not marked");
        votes[commitment][msg.sender] = true;
        voted.push(commitment);
    }
}

/// @notice Upgrades like the library alone: it compares nothing after the switch. It shows what new code would
/// do that the vault's own comparison refuses.
contract CarelessRelease is SecondRelease {
    constructor(Fixed memory values) SecondRelease(values) {}

    function upgradeToAndCall(address newImplementation, bytes memory data)
        public
        payable
        override
    {
        UUPSUpgradeable.upgradeToAndCall(newImplementation, data);
    }
}

/// @notice Its call that comes with the upgrade changes one thing that must stay.
contract ChangingRelease is SecondRelease {
    uint256 public constant CHANGES = 18;

    constructor(Fixed memory values) SecondRelease(values) {}

    function change(uint256 which) external {
        if (which == 0) deploymentBlock = block.number;
        if (which == 1) stateTree.size -= 1;
        if (which == 2) keystoreTree.root ^= 1;
        if (which == 3) approvedSize += 1;
        if (which == 4) spentCount += 1;
        if (which == 5) totalOwed -= 1;
        if (which == 6) storedCap -= 1;
        if (which == 7) storedMaxDeposit -= 1;
        if (which == 8) approvalsPublisher = address(this);
        if (which == 9) approvalsEncryptionKey ^= bytes32(uint256(1));
        if (which == 10) settingsAdmin = address(this);
        if (which == 11) pendingSettingsAdmin = address(this);
        if (which == 12) {
            uint256 slot = uint256(keccak256("galeon.vault.upgrade")) - 1;
            slot = uint256(keccak256(abi.encode(slot))) & ~uint256(0xff);
            assembly ("memory-safe") {
                sstore(add(slot, 1), address()) // the pending upgrade admin
            }
        }
        if (which == 13) depositCount -= 1;
        if (which >= 14 && which < 18) {
            uint256 slot = [uint256(50), 56, 57, 58][which - 14]; // the test record of one map
            assembly ("memory-safe") {
                sstore(slot, xor(sload(slot), 1))
            }
        }
    }
}

/// @notice Its call that comes with the upgrade exchanges two slots. What it reads then is what new code with
/// those two variables in each other's place would read on the storage as it was.
contract SwappingRelease is SecondRelease {
    constructor(Fixed memory values) SecondRelease(values) {}

    function swap(uint256 one, uint256 other) external {
        assembly ("memory-safe") {
            let value := sload(one)
            sstore(one, sload(other))
            sstore(other, value)
        }
    }
}

contract Front {
    uint256 internal front;
}

/// @notice A new variable before the others, so every slot moves by one.
contract ShiftedRelease is Front, UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {}

    function release() public pure override returns (uint64) {
        return 2;
    }
}

/// @notice Passes every comparison, and can never be upgraded again.
contract StuckRelease is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {}

    function release() public pure override returns (uint64) {
        return 2;
    }

    function _authorizeUpgrade(address) internal view override {
        if (address(this) != address(0)) revert("stuck");
    }
}

/// @notice Passes every comparison, takes the money, and changes a nullifying key and a node inside a tree.
contract ThievingRelease is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {}

    function release() public pure override returns (uint64) {
        return 2;
    }

    function take(address to, address owner) external {
        TestUsdc(token).transfer(to, TestUsdc(token).balanceOf(address(this)));
        keysOf[owner].nullifyingKeyHash = 1;
        stateTree.left[0] = 1;
    }
}

/// @notice Answers everything like the good release `real`, except one read, and only when it is asked
/// directly or only through a proxy. It can also have another proxy type, or none.
contract OddRelease {
    enum Kind {
        OtherAnswer,
        Reverts,
        Longer,
        Shorter,
        Above64Bits, // of a release number, whose last 64 bits stay right
        One // the number of the first release
    }

    address private immutable SELF = address(this);
    address private immutable REAL;
    bytes4 private immutable READ;
    Kind private immutable KIND;
    bool private immutable DIRECTLY;
    bytes32 private immutable PROXY_TYPE;

    constructor(address real, bytes4 read, Kind kind, bool directly, bytes32 proxyType) {
        REAL = real;
        READ = read;
        KIND = kind;
        DIRECTLY = directly;
        PROXY_TYPE = proxyType;
    }

    function proxiableUUID() external view returns (bytes32) {
        require(PROXY_TYPE != 0, "no proxy type");
        return PROXY_TYPE;
    }

    fallback(bytes calldata data) external returns (bytes memory) {
        (bool success, bytes memory answer) = REAL.delegatecall(data);
        require(success, "the real one refused");
        if (msg.sig != READ || (address(this) == SELF) != DIRECTLY) return answer;
        require(KIND != Kind.Reverts, "odd");
        if (KIND == Kind.Longer) return bytes.concat(answer, new bytes(32));
        if (KIND == Kind.One) return abi.encode(1);
        if (KIND == Kind.Above64Bits) {
            answer[23] = 0x01;
            return answer;
        }
        if (KIND == Kind.OtherAnswer) {
            answer[answer.length - 1] ^= 0x01;
            return answer;
        }
        assembly ("memory-safe") {
            mstore(answer, sub(mload(answer), 32))
        }
        return answer;
    }
}
