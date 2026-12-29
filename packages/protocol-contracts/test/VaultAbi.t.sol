// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-002
pragma solidity 0.8.39;

import {IGaleonVault as V, IUpgradeableGaleonVault as U} from "../src/IGaleonVault.sol";

interface Vm {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function recordLogs() external;
    function getRecordedLogs() external returns (Log[] memory);
    function readFile(string calldata path) external view returns (string memory);
    function split(string calldata text, string calldata separator)
        external
        pure
        returns (string[] memory);
}

/// @notice Keeps the last call it received, so that calls can be written with named arguments.
contract Recorder {
    bytes public sent;

    fallback() external {
        sent = msg.data;
    }
}

/// @notice Pins the ABI and the bytes it produces. `ABI` is the hash of the compiler's whole ABI, so any
/// change to an entry fails here, and `pnpm abi:check` names the entry. The other hashes pin encoded
/// samples. They were made by ethers 6.13.5 from the exported ABI, so a second encoder agrees with
/// Solidity's. The ABI itself comes from the compiler, and people review it in `abi/entries.txt`.
contract VaultAbiTest {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    address constant FUNDER = 0x3333333333333333333333333333333333333333;
    address constant FEE_RECIPIENT = 0x4444444444444444444444444444444444444444;
    address constant DESTINATION = 0x5555555555555555555555555555555555555555;
    address constant OWNER = 0xc9449b4d0cFe205F29b3FdeE5929449342fed03F;
    address constant HASH_3 = 0x6666666666666666666666666666666666666666;
    bytes32 constant VIEWING_KEY =
        0xabababababababababababababababababababababababababababababababab;
    uint256 constant COMMITMENT = 1234567890123456789012345678901234567890;
    uint256 constant DEADLINE = 1800000000;

    // Printed by scripts/abi-vectors.mjs, which also compares them with --check
    bytes32 constant ABI = 0x437271fb33f3914279265843977390059041d35380b1eb52c7a09ce11b824176;
    bytes32 constant REGISTER = 0x93686eed35f46a038ba054f8cd0441bb7c92a1ce04a82d5a99664f95842efc8c;
    bytes32 constant DEPOSIT = 0x9699db35f23dfae82237401354d4582d2d8bd78efcc8096415be2aafa59fcb30;
    bytes32 constant PUBLISH = 0x7868fe521f45a8a43660ccde8f462bf67138dd59f09dc1d64d2211f0f861cdf2;
    bytes32 constant WITHDRAW = 0xbf7df26b6dad54c33f6b7233505ab713f6abae2a02bcabf40cbe2a4f8089f22f;
    bytes32 constant PUBLIC_RETURN =
        0x6b6a96314bce59498942f0e77b44fc492a15d78d559fe84bb1db0889a52101c8;
    bytes32 constant READ_CALLS =
        0x13d9296c3fd2b5ba59c53b71aa304c1dd8fe567eef4264cd2be5e68704fd31ea;
    bytes32 constant READ_ANSWERS =
        0x58955426e26508679ca7774df81803f50e81a32f36cd3d78c71e886b370281e0;
    bytes32 constant EVENTS = 0x455884dbd1758f5aadc72551142db42ea5034b2189ec74107ea4719553a31c4d;
    bytes32 constant ERRORS = 0x4e9635b0f9b5e1dcb914adfaad677f487420cc7c3cce8f9da1d4ef17f7a48f8f;

    // The reads, events and errors that came with changeable settings and upgrades.
    bytes32 constant SETTINGS_READ_CALLS =
        0xc78169ee406fe9780c540891b85e39e3cef8207c83d2a3326fd46042a683be96;
    bytes32 constant SETTINGS_READ_ANSWERS =
        0x0e33ff53a8895b8e4a51a43dc0d0cb12ea190a7e54705e57c939aff5924ed777;
    bytes32 constant SETTINGS_EVENTS =
        0x2852effe9d18bded431c989e25e2f5f56a13b264fab03d67d0c4e42ae2f9d87f;
    bytes32 constant SETTINGS_ERRORS =
        0xc53eface878f5c06ac62d9712ce4523842341bb29a72cae1c18572eee3864599;

    function filled(uint256 length, bytes1 value) internal pure returns (bytes memory out) {
        out = new bytes(length);
        for (uint256 i; i < length; i++) {
            out[i] = value;
        }
    }

    function check(bytes memory encoded, bytes32 expected) internal pure {
        require(keccak256(encoded) == expected, "encoding changed");
    }

    /// @dev Reads what the compiler wrote for this run, not the exported file.
    function testWholeAbi() external view {
        string memory artifact = vm.readFile("out/IGaleonVault.sol/IUpgradeableGaleonVault.json");
        string memory entries = vm.split(artifact, ",\"bytecode\":")[0];
        require(keccak256(bytes(entries)) == ABI, "ABI changed: run pnpm abi:check");
    }

    /// @dev The ABI shows an enum as `uint8`, so a member added at the end changes no hash.
    function testLastEnumMembers() external pure {
        require(type(V.Tree).max == V.Tree.Approved, "Tree has a new last member");
        require(
            type(V.Operation).max == V.Operation.PublicReturn, "Operation has a new last member"
        );
    }

    function testRegister() external {
        Recorder recorder = new Recorder();
        V(address(recorder))
            .register({
                owner: OWNER,
                nullifyingKeyHash: 1111,
                authDigest: 2222,
                viewingKey: VIEWING_KEY,
                nonce: 0,
                deadline: DEADLINE,
                signature: filled(65, 0x1b)
            });
        check(recorder.sent(), REGISTER);
    }

    function testDeposit() external {
        Recorder recorder = new Recorder();
        V.DepositTerms memory terms = V.DepositTerms({
            funder: FUNDER,
            commitment: COMMITMENT,
            value: 75000000,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT,
            deadline: DEADLINE
        });
        V(address(recorder))
            .deposit({
                terms: terms,
                envelope: filled(314, 0x02),
                approvalsRecord: filled(314, 0xa5),
                proof: filled(512, 0x07)
            });
        check(recorder.sent(), DEPOSIT);
    }

    function testPublishApprovals() external {
        Recorder recorder = new Recorder();
        V(address(recorder)).publishApprovals({root: 77, size: 2});
        check(recorder.sent(), PUBLISH);
    }

    function testWithdraw() external {
        Recorder recorder = new Recorder();
        bytes[] memory envelopes = new bytes[](1);
        envelopes[0] = filled(314, 0x02);
        V.WithdrawTerms memory terms = V.WithdrawTerms({
            shape: 257,
            destination: DESTINATION,
            amountOut: 30500000,
            fee: 500000,
            feeRecipient: FEE_RECIPIENT,
            adapter: address(0),
            quoteId: 0,
            deadline: DEADLINE
        });
        V(address(recorder))
            .withdraw({
                nullifier: 5,
                commitment: 99,
                roots: V.ProofRoots({state: 11, keystore: 12, approved: 13}),
                terms: terms,
                envelopes: envelopes,
                proof: filled(512, 0x07)
            });
        check(recorder.sent(), WITHDRAW);
    }

    function testPublicReturn() external {
        Recorder recorder = new Recorder();
        V.PublicReturnTerms memory terms = V.PublicReturnTerms({
            commitment: COMMITMENT,
            keystoreRoot: 12,
            owner: OWNER,
            value: 75000000,
            label: 88,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT,
            deadline: DEADLINE
        });
        V(address(recorder))
            .publicReturn({
                nullifier: 7, terms: terms, signature: filled(65, 0x1b), proof: filled(512, 0x07)
            });
        check(recorder.sent(), PUBLIC_RETURN);
    }

    function testReads() external pure {
        bytes memory records = bytes.concat(
            abi.encodeCall(V.summary, ()),
            abi.encodeCall(V.ownerRecord, (OWNER)),
            abi.encodeCall(V.commitmentRecord, (COMMITMENT)),
            abi.encodeCall(V.isSpent, (5)),
            abi.encodeCall(V.rootRecord, (V.Tree.Approved, 77)),
            abi.encodeCall(V.totalOwed, ()),
            abi.encodeCall(V.cap, ())
        );
        bytes memory identity = bytes.concat(
            abi.encodeCall(V.configId, ()),
            abi.encodeCall(V.version, ()),
            abi.encodeCall(V.keystore, ()),
            abi.encodeCall(V.token, ()),
            abi.encodeCall(V.adapter, ()),
            abi.encodeCall(V.deploymentBlock, ()),
            abi.encodeCall(V.approvalsPublisher, ()),
            abi.encodeCall(V.approvalsEncryptionKey, ())
        );
        bytes memory contracts = bytes.concat(
            abi.encodeCall(V.depositVerifier, ()),
            abi.encodeCall(V.withdrawalVerifier, ()),
            abi.encodeCall(V.publicReturnVerifier, ()),
            abi.encodeCall(V.hash2, ()),
            abi.encodeCall(V.hash3, ())
        );
        check(bytes.concat(records, identity, contracts), READ_CALLS);
    }

    /// @dev The types here are written by hand. `testWholeAbi` pins the declared return types.
    function testReadAnswers() external pure {
        V.Summary memory summary = V.Summary({
            state: V.TreeSummary({root: 11, size: 3}),
            keystore: V.TreeSummary({root: 12, size: 2}),
            approved: V.TreeSummary({root: 13, size: 1}),
            spentCount: 4,
            spentHash: bytes32(uint256(21)),
            deliveredHash: bytes32(uint256(22)),
            paused: false,
            switchedOff: false
        });
        V.OwnerRecord memory owner = V.OwnerRecord({
            registered: true,
            nullifyingKeyHash: 1111,
            authDigest: 2222,
            viewingKey: VIEWING_KEY,
            nonce: 1
        });
        bytes memory records = bytes.concat(
            abi.encode(summary),
            abi.encode(owner),
            abi.encode(V.CommitmentRecord({issued: true, fromDeposit: true, value: 75000000})),
            abi.encode(true),
            abi.encode(V.RootRecord({known: true, retiredAt: DEADLINE})),
            abi.encode(uint256(75000000)),
            abi.encode(uint256(10000000000))
        );
        bytes memory identity = bytes.concat(
            abi.encode(VIEWING_KEY),
            abi.encode(uint64(1)),
            abi.encode(FUNDER),
            abi.encode(FEE_RECIPIENT),
            abi.encode(address(0)),
            abi.encode(uint256(123)),
            abi.encode(OWNER),
            abi.encode(VIEWING_KEY)
        );
        bytes memory contracts = bytes.concat(
            abi.encode(FUNDER),
            abi.encode(FEE_RECIPIENT),
            abi.encode(DESTINATION),
            abi.encode(OWNER),
            abi.encode(HASH_3)
        );
        check(bytes.concat(records, identity, contracts), READ_ANSWERS);
    }

    function testSettingsReads() external pure {
        bytes memory calls = bytes.concat(
            abi.encodeCall(V.maxDeposit, ()),
            abi.encodeCall(V.settingsMax, ()),
            abi.encodeCall(V.settingsAdmin, ()),
            abi.encodeCall(V.pendingSettingsAdmin, ()),
            abi.encodeCall(U.implementation, ()),
            abi.encodeCall(U.release, ()),
            abi.encodeCall(U.upgradeAdmin, ()),
            abi.encodeCall(U.pendingUpgradeAdmin, ())
        );
        check(calls, SETTINGS_READ_CALLS);
        bytes memory answers = bytes.concat(
            abi.encode(uint256(5000000000)),
            abi.encode(uint256(20000000000)),
            abi.encode(FUNDER),
            abi.encode(FEE_RECIPIENT),
            abi.encode(DESTINATION),
            abi.encode(uint64(2)),
            abi.encode(OWNER),
            abi.encode(HASH_3)
        );
        check(answers, SETTINGS_READ_ANSWERS);
    }

    function testEvents() external {
        vm.recordLogs();
        emitNoteEvents();
        emitOtherEvents();
        check(recorded(), EVENTS);
    }

    function testSettingsEvents() external {
        vm.recordLogs();
        emit V.CapChanged({oldCap: 100, newCap: 50});
        emit V.MaxDepositChanged({oldMaxDeposit: 60, newMaxDeposit: 40});
        emit V.ApprovalsPublisherChanged({oldPublisher: FUNDER, newPublisher: OWNER});
        emit V.ApprovalsEncryptionKeyChanged({oldKey: bytes32(uint256(21)), newKey: VIEWING_KEY});
        emit V.SettingsAdminNamed({admin: FUNDER, pendingAdmin: FEE_RECIPIENT});
        emit V.SettingsAdminChanged({oldAdmin: FUNDER, newAdmin: FEE_RECIPIENT});
        emit U.UpgradeAdminNamed({admin: OWNER, pendingAdmin: HASH_3});
        emit U.UpgradeAdminChanged({oldAdmin: OWNER, newAdmin: HASH_3});
        emit U.CodeReleased({oldRelease: 1, newRelease: 2, implementation: DESTINATION});
        check(recorded(), SETTINGS_EVENTS);
    }

    /// @dev The topic count shows where the topics end, so moving a field between topics and data changes
    /// the hash.
    function recorded() internal returns (bytes memory all) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; i++) {
            bytes32[] memory topics = logs[i].topics;
            all = bytes.concat(
                all, abi.encode(topics.length), abi.encodePacked(topics), logs[i].data
            );
        }
    }

    function emitNoteEvents() internal {
        uint256[] memory nullifiers = new uint256[](1);
        nullifiers[0] = 5;

        emit V.NoteAdded({
            leafIndex: 3, commitment: COMMITMENT, timestamp: DEADLINE, envelope: filled(314, 0x02)
        });
        emit V.Deposit({
            commitment: COMMITMENT,
            funder: FUNDER,
            value: 75000000,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT,
            approvalsRecord: filled(314, 0xa5)
        });
        emit V.NullifierSpent({nullifier: 5, position: 1, operation: V.Operation.PublicReturn});
        emit V.Withdrawal({
            nullifiers: nullifiers,
            destination: DESTINATION,
            amountOut: 30500000,
            fee: 500000,
            feeRecipient: FEE_RECIPIENT,
            adapter: address(0),
            quoteId: 0
        });
    }

    function emitOtherEvents() internal {
        emit V.PublicReturn({
            commitment: COMMITMENT,
            nullifier: 7,
            owner: OWNER,
            value: 75000000,
            label: 88,
            fee: 10000,
            feeRecipient: FEE_RECIPIENT
        });
        emit V.KeysRegistered({
            leafIndex: 2,
            owner: OWNER,
            nullifyingKeyHash: 1111,
            authDigest: 2222,
            viewingKey: VIEWING_KEY,
            position: 2
        });
        emit V.RootPublished({tree: V.Tree.Approved, root: 77, size: 2, timestamp: DEADLINE});
    }

    function testErrors() external view {
        check(
            bytes.concat(
                collect(this.stateErrors, 9),
                collect(this.limitErrors, 5),
                collect(this.badCallErrors, 9),
                collect(this.paymentErrors, 5),
                collect(this.callerErrors, 8),
                collect(this.transferErrors, 2)
            ),
            ERRORS
        );
        check(collect(this.settingsErrors, 1), SETTINGS_ERRORS);
    }

    function settingsErrors(uint256 i) external pure {
        require(i != 0, V.DepositTooLarge({value: 100, maxDeposit: 50}));
    }

    /// @dev Joins the revert data of `fails(0)` to `fails(count - 1)`.
    function collect(function(uint256) external pure fails, uint256 count)
        internal
        pure
        returns (bytes memory all)
    {
        for (uint256 i; i < count; i++) {
            try fails(i) {
                revert("no error for this number");
            } catch (bytes memory data) {
                all = bytes.concat(all, data);
            }
        }
    }

    function stateErrors(uint256 i) external pure {
        require(i != 0, V.UnknownRoot({tree: V.Tree.Keystore, root: 12}));
        require(i != 1, V.StateRootExpired({root: 11, retiredAt: DEADLINE}));
        require(i != 2, V.ApprovedRootReplaced({root: 13}));
        require(i != 3, V.DeadlinePassed({deadline: DEADLINE}));
        require(i != 4, V.NothingApproved());
        require(i != 5, V.NotEnoughGas());
        require(i != 6, V.NullifierAlreadySpent({nullifier: 5}));
        require(i != 7, V.CommitmentAlreadyUsed({commitment: 99}));
        require(i != 8, V.OwnerAlreadyRegistered({owner: OWNER}));
    }

    function limitErrors(uint256 i) external pure {
        require(i != 0, V.CapExceeded({value: 100, room: 50}));
        require(i != 1, V.StateTreeFull());
        require(i != 2, V.KeystoreFull());
        require(i != 3, V.ApprovalPlacesFull());
        require(i != 4, V.TooManyApprovals({size: 262145}));
    }

    function badCallErrors(uint256 i) external pure {
        require(i != 0, V.InvalidProof());
        require(i != 1, V.NotBelowFieldSize({value: type(uint256).max}));
        require(i != 2, V.AmountTooLarge({amount: 1 << 128}));
        require(i != 3, V.ZeroContext());
        require(i != 4, V.ZeroValue());
        require(i != 5, V.ZeroViewingKey());
        require(i != 6, V.UnsupportedShape({shape: 513}));
        require(i != 7, V.WrongEnvelopeCount({count: 2}));
        require(i != 8, V.WrongEnvelopeLength({length: 313}));
    }

    function paymentErrors(uint256 i) external pure {
        require(i != 0, V.FeeTooHigh({fee: 10000}));
        require(i != 1, V.WrongFeeRecipient({feeRecipient: FEE_RECIPIENT}));
        require(i != 2, V.WrongDestination({destination: DESTINATION}));
        require(i != 3, V.AdapterNotZero({adapter: FUNDER}));
        require(i != 4, V.QuoteIdNotZero({quoteId: VIEWING_KEY}));
    }

    function callerErrors(uint256 i) external pure {
        require(i != 0, V.InvalidSignature());
        require(i != 1, V.WrongNonce({nonce: 1, expected: 0}));
        require(i != 2, V.CallerNotFunder({caller: FUNDER}));
        require(i != 3, V.CallerNotOwner({caller: FUNDER}));
        require(i != 4, V.FeeNotSigned({fee: 10000}));
        require(i != 5, V.CallerNotPublisher({caller: FUNDER}));
        require(i != 6, V.ApprovedRootSizeMismatch({root: 77, size: 0}));
        require(i != 7, V.CommitmentNotIssued({commitment: 99}));
    }

    function transferErrors(uint256 i) external pure {
        require(i != 0, V.TransferFailed());
        require(i != 1, V.InexactTransfer({account: FUNDER, expected: 100, actual: 99}));
    }
}
