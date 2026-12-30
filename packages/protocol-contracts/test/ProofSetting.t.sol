// SPDX-License-Identifier: GPL-3.0-or-later
// Provenance: P-030
pragma solidity 0.8.39;

import {Bindings} from "../src/Bindings.sol";
import {IGaleonVault as V} from "../src/IGaleonVault.sol";
import {VaultBase} from "./VaultBase.sol";

/// @notice Pins what real proofs are made for: the accounts, and the contexts of five withdrawals. The
/// contexts were computed with ethers from the same values. If this fails, the setting has changed and
/// every proof must be made again.
contract ProofSettingTest is VaultBase {
    uint256 constant DEADLINE = START + 1 days;

    function testAccounts() external pure {
        address[8] memory accounts =
            [DEPLOYER, PUBLISHER, OWNER_A, OWNER_B, FUNDER, DESTINATION, FEE_RECIPIENT, STRANGER];
        for (uint32 i; i < 8; i++) {
            require(vm.addr(vm.deriveKey(MNEMONIC, i)) == accounts[i], "account");
        }
    }

    /// @dev External, for calldata.
    function context(V.WithdrawTerms calldata terms, bytes[] calldata envelopes)
        external
        view
        returns (uint256)
    {
        return Bindings.contextOf(Bindings.withdrawalHash(vaultId(VAULT), terms, envelopes));
    }

    function check(uint256 amountOut, uint256 fee, bytes1 fill, uint256 expected) internal view {
        V.WithdrawTerms memory terms = V.WithdrawTerms({
            shape: 257,
            destination: amountOut == 0 ? address(0) : DESTINATION,
            amountOut: amountOut,
            fee: fee,
            feeRecipient: fee == 0 ? address(0) : FEE_RECIPIENT,
            adapter: address(0),
            quoteId: 0,
            deadline: DEADLINE
        });
        bytes[] memory envelopes = new bytes[](1);
        envelopes[0] = filled(314, fill);
        eq(this.context(terms, envelopes), expected, "context");
    }

    function testContexts() external view {
        // Part of a note with a fee, a private payment, and a whole note twice.
        check(
            30.5e6,
            0.5e6,
            0x21,
            9611458626727674503430902578462355023005955241773075290391046114101642747378
        );
        check(
            0,
            0,
            0x22,
            21496184689086749954781681806538947423984216284369335996083203537922719308703
        );
        check(
            50e6,
            0,
            0x23,
            42170052875938835800136361823434928096615833433982326228672828060727040890616
        );
        check(
            50e6,
            0,
            0x24,
            35563957491258619929839521012933928268084299335622660721839699452494527995823
        );
        // The fee takes the whole amount.
        check(
            30.5e6,
            30.5e6,
            0x25,
            3056266817319123358996651532173583919609709877852778165623215034301451141917
        );
    }
}
