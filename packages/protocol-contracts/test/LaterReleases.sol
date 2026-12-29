// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-055
pragma solidity 0.8.39;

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

/// @notice Its call that comes with the upgrade changes one thing that must stay.
contract ChangingRelease is SecondRelease {
    uint256 public constant CHANGES = 13;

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

/// @notice Passes every comparison, takes the money and replaces a nullifying key.
contract ThievingRelease is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {}

    function release() public pure override returns (uint64) {
        return 2;
    }

    function take(address to, address owner) external {
        TestUsdc(token).transfer(to, TestUsdc(token).balanceOf(address(this)));
        keysOf[owner].nullifyingKeyHash = 1;
    }
}

/// @notice Answers everything like the good release `real`, except one read, and only when it is asked
/// directly or only through a proxy. It can also have another proxy type, or none.
contract OddRelease {
    enum Kind {
        OtherAnswer,
        Reverts,
        Longer,
        Shorter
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
