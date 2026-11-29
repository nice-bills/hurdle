// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// v7: shares are ERC20, transferable between depositors, never from or to the curator.
contract V5Features is VaultFixture {
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA);

    function _deficitVault() internal returns (uint256 d) {
        vault = _newVault(6e18);
        _losingEpoch(0); // ends with vault.settle(): the bond has paid a shortfall
        d = vault.deficit();
        assertGt(d, 0, "scenario: no deficit");
        assertFalse(vault.fired(), "scenario: fired");
        _fund(BOB, address(vault), 100e18, 100e18);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 10);
    }

    function test_erc20Metadata() public {
        vault = _newVault(1e18);
        assertEq(vault.name(), "Hurdle Vault Share");
        assertEq(vault.symbol(), "hvSHARE");
        assertEq(vault.decimals(), 18);
    }

    /// Mint (firstDeposit) and burn (withdraw) emit Transfer, so balances can be indexed.
    function test_mintBurnTransferEvents() public {
        HurdleVault v = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        _fund(CURATOR, address(v), 0, 1e18);
        vm.prank(CURATOR);
        v.postBond(1e18);
        _fund(CURATOR, address(v), 10e18, 10e18);
        vm.expectEmit(true, true, false, true, address(v));
        emit IHurdleVault.Transfer(address(0), ALICE, 20e18 - 1000);
        vm.prank(CURATOR);
        v.firstDeposit(10e18, 10e18, ALICE);
        vm.expectEmit(true, true, false, true, address(v));
        emit IHurdleVault.Transfer(ALICE, address(0), 5e18);
        vm.prank(ALICE);
        v.withdraw(5e18);
    }

    function test_transferMovesSharesAndEmits() public {
        vault = _newVault(1e18);
        uint256 supply = vault.totalSupply();
        vm.expectEmit(true, true, false, true, address(vault));
        emit IHurdleVault.Transfer(ALICE, BOB, 7e18);
        vm.prank(ALICE);
        assertTrue(vault.transfer(BOB, 7e18));
        assertEq(vault.balanceOf(BOB), 7e18);
        assertEq(vault.balanceOf(ALICE), 20e18 - 1000 - 7e18);
        assertEq(vault.totalSupply(), supply);
    }

    function test_transferFromUsesAllowance() public {
        vault = _newVault(1e18);
        vm.prank(ALICE);
        vault.approve(BOB, 5e18);
        assertEq(vault.allowance(ALICE, BOB), 5e18);
        vm.prank(BOB);
        vault.transferFrom(ALICE, CAROL, 2e18);
        assertEq(vault.allowance(ALICE, BOB), 3e18);
        assertEq(vault.balanceOf(CAROL), 2e18);
        vm.prank(BOB);
        vm.expectRevert(); // 3e18 allowance left
        vault.transferFrom(ALICE, CAROL, 4e18);
        // infinite allowance is not decremented
        vm.prank(ALICE);
        vault.approve(BOB, type(uint256).max);
        vm.prank(BOB);
        vault.transferFrom(ALICE, CAROL, 1e18);
        assertEq(vault.allowance(ALICE, BOB), type(uint256).max);
        // cannot move more than the balance
        vm.prank(ALICE);
        vm.expectRevert();
        vault.transfer(BOB, type(uint256).max - 1);
    }

    /// The curator can neither send nor receive shares, nor can anyone send to address(0).
    function test_curatorCannotSendOrReceive() public {
        vault = _newVault(1e18);
        vm.prank(ALICE);
        vm.expectRevert(IHurdleVault.NotTransferable.selector);
        vault.transfer(CURATOR, 1e18);
        vm.prank(CURATOR);
        vm.expectRevert(IHurdleVault.NotTransferable.selector);
        vault.transfer(ALICE, 0);
        vm.prank(CURATOR);
        vault.approve(BOB, type(uint256).max);
        vm.prank(BOB);
        vm.expectRevert(IHurdleVault.NotTransferable.selector);
        vault.transferFrom(CURATOR, BOB, 0);
        vm.prank(ALICE);
        vm.expectRevert(IHurdleVault.NotTransferable.selector);
        vault.transfer(address(0), 1e18);
    }

    /// The curator's free shares (carry) cannot leave: after a beat the curator holds shares it cannot move.
    function test_curatorCarrySharesAreLocked() public {
        vault = _newVault(1e18);
        _recenter(vault, 600);
        for (uint256 i; i < 60; ++i) _moveTo(i % 2 == 0 ? int24(300) : int24(-300));
        _moveTo(0);
        vault.settle();
        uint256 cur = vault.balanceOf(CURATOR);
        assertGt(cur, 0, "scenario: no carry");
        vm.prank(CURATOR);
        vm.expectRevert(IHurdleVault.NotTransferable.selector);
        vault.transfer(ALICE, cur);
    }

    /// A move between depositors changes nothing the accounting depends on: supply, excluded shares, deficit.
    /// Withdrawing the received shares then forgives the same deficit per share as if the sender had.
    function test_transferBetweenDepositorsKeepsDeficitPerShare() public {
        uint256 d0 = _deficitVault();
        uint256 t = vault.totalSupply();
        uint256 x = vault.bondShares() + vault.balanceOf(CURATOR);
        uint256 moved = vault.balanceOf(ALICE) / 4;

        vm.prank(ALICE);
        vault.transfer(BOB, moved);
        assertEq(vault.totalSupply(), t, "supply moved");
        assertEq(vault.bondShares() + vault.balanceOf(CURATOR), x, "excluded shares moved");
        assertEq(vault.deficit(), d0, "deficit moved");

        uint256 expected = FullMath.mulDiv(d0, moved, t - x);
        vm.prank(BOB);
        vault.withdraw(moved);
        assertEq(d0 - vault.deficit(), expected, "receiver did not carry the sender's deficit share");
    }

    /// Per depositor share, `deficit` is identical before and after transfers.
    function test_transferKeepsPerShareDeficitForBothHolders() public {
        _deficitVault();
        uint256 perShareBefore = vault.deficit() * 1e18 / (vault.totalSupply() - vault.bondShares() - vault.balanceOf(CURATOR));
        vm.prank(ALICE);
        vault.transfer(BOB, 3e18);
        vm.prank(ALICE);
        vault.transfer(CAROL, 1e18);
        uint256 perShareAfter = vault.deficit() * 1e18 / (vault.totalSupply() - vault.bondShares() - vault.balanceOf(CURATOR));
        assertEq(perShareAfter, perShareBefore);
    }

    /// Transferred shares are ordinary shares: the receiver can exit in kind.
    function test_receivedSharesWithdrawInKind() public {
        vault = _newVault(1e18);
        _recenter(vault, 600);
        vm.prank(ALICE);
        vault.transfer(BOB, 5e18);
        MockERC20 t0 = MockERC20(Currency.unwrap(currency0));
        MockERC20 t1 = MockERC20(Currency.unwrap(currency1));
        uint256 b0 = t0.balanceOf(BOB);
        uint256 b1 = t1.balanceOf(BOB);
        vm.prank(BOB);
        (uint256 a0, uint256 a1) = vault.withdraw(5e18);
        assertGt(a0 + a1, 0);
        assertEq(t0.balanceOf(BOB) - b0, a0);
        assertEq(t1.balanceOf(BOB) - b1, a1);
        assertEq(vault.balanceOf(BOB), 0);
    }
}
