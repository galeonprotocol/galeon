// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-022
pragma solidity 0.8.39;

import {ERC1967Proxy} from "@openzeppelin/contracts/proxy/ERC1967/ERC1967Proxy.sol";

import {Bindings} from "../src/Bindings.sol";
import {GaleonVault} from "../src/GaleonVault.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {LeanTree} from "../src/LeanTree.sol";
import {IPoseidon2, IPoseidon3} from "../src/Poseidon.sol";
import {UpgradeableGaleonVault} from "../src/UpgradeableGaleonVault.sol";
import {IDepositVerifier, IPublicReturnVerifier, IWithdrawalVerifier} from "../src/Verifiers.sol";
import {TestUsdc} from "./TestUsdc.sol";
import {TreeBase, Vm} from "./TreeBase.sol";

/// @notice The vault with its counters and records open to tests, to reach limits that would take
/// hundreds of thousands of calls. It changes no check, and it only deploys on Foundry's local chain.
contract VaultHarness is UpgradeableGaleonVault {
    constructor(Fixed memory values) UpgradeableGaleonVault(values) {
        require(block.chainid == 31337, "tests only");
    }

    function setSize(V.Tree tree, uint256 size) external {
        LeanTree.Data storage data = tree == V.Tree.State ? stateTree : keystoreTree;
        data.size = size;
    }

    function setDepositCount(uint256 count) external {
        depositCount = count;
    }

    function setTotalOwed(uint256 amount) external {
        totalOwed = amount;
    }

    function setIssued(uint256 commitment) external {
        commitments[commitment] = Issued(true, false, 0);
    }

    function setSpent(uint256 nullifier) external {
        spent[nullifier] = true;
    }

    function setRoot(V.Tree tree, uint256 root) external {
        LeanTree.Data storage data = tree == V.Tree.State ? stateTree : keystoreTree;
        uint256 old = data.root;
        data.root = root;
        _recordRoot(tree, old, root, data.size);
    }

    function pull(address from, uint256 amount) external nonReentrant {
        _pull(from, amount);
    }

    function pay(address to, uint256 amount) external nonReentrant {
        _pay(to, amount);
    }

    /// @dev Calls the vault from inside an operation.
    function callInside(bytes calldata data) external nonReentrant returns (bytes memory answer) {
        (, answer) = address(this).call(data);
    }
}

/// @notice One fixed setting for every vault test: chain, addresses, times and accounts. Real proofs are
/// made for it, so a change here makes them useless. The accounts are Foundry's public test accounts.
/// The vault is the real proxy of the library with the vault's code behind it.
abstract contract VaultBase is TreeBase {
    string constant MNEMONIC = "test test test test test test test test test test test junk";

    uint256 constant CHAIN = 31337;
    uint256 constant START = 1800000000;
    uint256 constant CAP = 10_000e6;
    bytes32 constant CONFIG_ID = 0x8112b8f73692a6fe8f54035496fe4db688ec1762f907a667e5c2417e06822ae5;
    bytes32 constant APPROVALS_KEY =
        0x0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a;

    // Accounts 0 to 7 of the mnemonic.
    address constant DEPLOYER = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;
    address constant PUBLISHER = 0x70997970C51812dc3A010C7d01b50e0d17dc79C8;
    address constant OWNER_A = 0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC;
    address constant OWNER_B = 0x90F79bf6EB2c4f870365E785982E1f101E93b906;
    address constant FUNDER = 0x15d34AAf54267DB7D7c367839AAf71A00a2C6A65;
    address constant DESTINATION = 0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc;
    address constant FEE_RECIPIENT = 0x976EA74026E726554dB657fA54763abd0C3a0aa9;
    address constant STRANGER = 0x14dC79964da2C08b23698B3D3cc7Ca32193d9955;
    address constant SETTINGS_ADMIN = address(0x5e77);
    address constant UPGRADE_ADMIN = address(0xc0de);
    uint32 constant A = 2;
    uint32 constant B = 3;
    uint256 constant CURVE_ORDER =
        0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141; // of secp256k1

    // Contracts 5 and 6 of the deployer, after the two hashes and the three verifiers. The address of a
    // contract depends on the account and the count only, so a change in the code doesn't move it. The code
    // behind the vault comes from another account, so that it doesn't use up a number.
    address constant USDC = 0x5FC8d32690cc91D4c39d9d3abcBD16989F875707;
    address constant VAULT = 0x0165878A594ca255338adfa4d48449f69242Eb8F;

    GaleonVault.Fixed fixedValues;
    GaleonVault.Start firstSettings;
    TestUsdc usdc;
    GaleonVault vault;
    address vaultCode; // behind the proxy

    function setUp() public virtual override {
        require(block.chainid == CHAIN, "chain");
        vm.warp(START);
        fixedValues.hash2 = IPoseidon2(deployCode(creationCode(".poseidon2.creationCode")));
        fixedValues.hash3 = IPoseidon3(deployCode(creationCode(".poseidon3.creationCode")));
        fixedValues.depositVerifier = IDepositVerifier(deployCode(verifierCode("deposit")));
        fixedValues.withdrawalVerifier = IWithdrawalVerifier(deployCode(verifierCode("withdrawal")));
        fixedValues.publicReturnVerifier =
            IPublicReturnVerifier(deployCode(verifierCode("publicReturn")));
        vm.prank(DEPLOYER);
        usdc = newUsdc();
        fixedValues.token = address(usdc);
        fixedValues.settingsMax = CAP;
        fixedValues.version = 1;
        fixedValues.configId = CONFIG_ID;
        firstSettings.cap = CAP;
        firstSettings.maxDeposit = CAP;
        firstSettings.approvalsPublisher = PUBLISHER;
        firstSettings.approvalsEncryptionKey = APPROVALS_KEY;
        firstSettings.settingsAdmin = SETTINGS_ADMIN;
        vault = newVault();
        require(address(usdc) == USDC && address(vault) == VAULT, "addresses");
        hash2 = fixedValues.hash2;
        hash3 = fixedValues.hash3;
    }

    function verifierCode(string memory name) internal view returns (bytes memory) {
        string memory key = string.concat(".verifiers.", name, ".creationCode");
        return vm.parseJsonBytes(vm.readFile("generated/verifiers.json"), key);
    }

    function deployCode(bytes memory code) internal returns (address) {
        vm.prank(DEPLOYER);
        return deploy(code);
    }

    /// @dev A test of what USDC itself refuses puts another one here, at the same address.
    function newUsdc() internal virtual returns (TestUsdc) {
        return new TestUsdc();
    }

    function newVault() internal virtual returns (GaleonVault) {
        vaultCode = newCode();
        bytes memory start = startCall();
        vm.prank(DEPLOYER);
        return GaleonVault(address(new ERC1967Proxy(vaultCode, start)));
    }

    /// @dev A test of limits puts the harness here instead. The vault gets the same address, so real proofs
    /// fit.
    function newCode() internal virtual returns (address) {
        return address(new UpgradeableGaleonVault(fixedValues));
    }

    function startCall() internal view returns (bytes memory) {
        return abi.encodeCall(UpgradeableGaleonVault.initialize, (firstSettings, UPGRADE_ADMIN));
    }

    /// @dev A vault whose records tests can set. It has another address, so real proofs don't fit it.
    function newHarness() internal returns (VaultHarness) {
        address code = address(new VaultHarness(fixedValues));
        return VaultHarness(address(new ERC1967Proxy(code, startCall())));
    }

    // ---------------------------------------------------------------------------------------------
    // Signatures
    // ---------------------------------------------------------------------------------------------

    function vaultId(address target) internal view returns (Bindings.VaultId memory) {
        return Bindings.VaultId(block.chainid, target, CONFIG_ID);
    }

    function signDigest(uint32 account, bytes32 digest) internal pure returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(vm.deriveKey(MNEMONIC, account), digest);
        return abi.encodePacked(r, s, v);
    }

    /// @dev The same signature with the high `s`. It recovers to the same account, so only the limit on `s`
    /// can refuse it.
    function withHighS(bytes memory signature, bytes32 digest)
        internal
        pure
        returns (bytes memory)
    {
        (bytes32 r, bytes32 s) = abi.decode(signature, (bytes32, bytes32));
        uint8 v = uint8(signature[64]);
        bytes32 high = bytes32(CURVE_ORDER - uint256(s));
        require(uint256(high) > CURVE_ORDER / 2, "not high");
        require(ecrecover(digest, 55 - v, r, high) == ecrecover(digest, v, r, s), "signer");
        return abi.encodePacked(r, high, 55 - v);
    }

    // ---------------------------------------------------------------------------------------------
    // Helpers
    // ---------------------------------------------------------------------------------------------

    function filled(uint256 length, bytes1 value) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; i++) {
            out[i] = value;
        }
    }

    /// @dev The one real proof of each circuit in `test/vectors`. It wasn't made for this vault.
    function realProof(string memory name) internal view returns (bytes memory) {
        string memory key = string.concat(".", name, ".proof");
        return vm.parseJsonBytes(vm.readFile("test/vectors/proofs.json"), key);
    }

    function expect(bytes memory error_) internal {
        vm.expectRevert(error_);
    }

    /// @dev Call before a refused call. `nothingChanged` ends it.
    function watch() internal {
        vm.startStateDiffRecording();
    }

    /// @dev Every storage slot of every contract that was written since `watch` has its old value again.
    /// The others weren't written, so this covers the whole state without a list of what to read.
    function nothingChanged() internal returns (uint256 writes) {
        Vm.AccountAccess[] memory calls = vm.stopAndReturnStateDiff();
        require(calls.length != 0, "no call was seen");
        for (uint256 i; i < calls.length; i++) {
            require(calls[i].oldBalance == calls[i].newBalance, "ether moved");
            Vm.StorageAccess[] memory accesses = calls[i].storageAccesses;
            for (uint256 j; j < accesses.length; j++) {
                if (!accesses[j].isWrite) continue;
                writes++;
                bytes32 current = vm.load(accesses[j].account, accesses[j].slot);
                require(current == firstValue(calls, accesses[j]), "a slot changed");
            }
        }
    }

    /// @dev The value of a slot before the first write to it.
    function firstValue(Vm.AccountAccess[] memory calls, Vm.StorageAccess memory write)
        private
        pure
        returns (bytes32)
    {
        for (uint256 i; i < calls.length; i++) {
            Vm.StorageAccess[] memory accesses = calls[i].storageAccesses;
            for (uint256 j; j < accesses.length; j++) {
                Vm.StorageAccess memory one = accesses[j];
                if (one.isWrite && one.account == write.account && one.slot == write.slot) {
                    return one.previousValue;
                }
            }
        }
        revert("no write");
    }

    /// @dev Everything the vault stores in its summary, with the total owed and its balance.
    function fingerprint(GaleonVault target) internal view returns (bytes32) {
        return keccak256(
            abi.encode(
                target.summary(), target.totalOwed(), TestUsdc(USDC).balanceOf(address(target))
            )
        );
    }
}
