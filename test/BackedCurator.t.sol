// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {HurdleVaultFactory} from "../src/HurdleVaultFactory.sol";
import {HurdleVaultCode} from "../src/HurdleVaultCode.sol";
import {BackedCurator, BackedCuratorFactory, IBackedVaultFactory} from "../src/BackedCurator.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// Shared setup for the "back a curator" tests: the live-style HurdleVaultFactory, the BackedCuratorFactory on top of
/// it, and a vault whose curator is a BackedCurator. HurdleVault is the unchanged production contract.
abstract contract BackedBase is VaultFixture {
    address constant OP = address(0xC0); // the human operator
    address constant B1 = address(0xB1);
    address constant B2 = address(0xB2);
    address constant B3 = address(0xB3);
    address constant KEEPER = address(0xEE);

    HurdleVaultFactory vf;
    BackedCuratorFactory bf;
    BackedCurator backed;
    MockERC20 t0;
    MockERC20 t1;

    function _hooks() internal view returns (address[] memory a) {
        a = new address[](1);
        a[0] = address(hook);
    }

    function _deployBacked(uint16 cutBps, address operator_) internal {
        (address k0, address k1) = HurdleVaultCode.deploy();
        vf = new HurdleVaultFactory(manager, _hooks(), k0, k1, keccak256(type(HurdleVault).creationCode));
        bf = new BackedCuratorFactory(IBackedVaultFactory(address(vf)));
        t0 = MockERC20(Currency.unwrap(currency0));
        t1 = MockERC20(Currency.unwrap(currency1));
        backed = bf.create(key, 2000, 200, 50, 600, operator_, cutBps, "Hurdle Backing: Test");
        vault = HurdleVault(payable(address(backed.vault())));
    }

    function _give(address who, uint256 a1) internal {
        t1.transfer(who, a1);
        vm.prank(who);
        t1.approve(address(backed), type(uint256).max);
    }

    function _back(address who, uint256 amount) internal returns (uint256 tokens) {
        _give(who, amount);
        vm.prank(who);
        tokens = backed.back(amount);
    }

    /// Operator funds and makes the first deposit (Alice owns the shares), after the first backer is in.
    function _open(uint256 bond) internal {
        _openBy(OP, bond);
    }

    function _openBy(address backer, uint256 bond) internal {
        _back(backer, bond);
        t0.transfer(OP, 10e18);
        t1.transfer(OP, 10e18);
        vm.startPrank(OP);
        t0.approve(address(backed), type(uint256).max);
        t1.approve(address(backed), type(uint256).max);
        backed.firstDeposit(10e18, 10e18, ALICE);
        vm.stopPrank();
    }

    function _opRecenter(int24 halfWidth) internal {
        int24 c = _floorTick();
        vm.prank(OP);
        backed.rebalance(c - halfWidth, c + halfWidth);
    }

    /// One narrow re-center per epoch on a steady trend; ends with a settle (the bond pays a shortfall).
    function _loss(int24 tick) internal returns (int24) {
        _opRecenter(120);
        for (uint256 i; i < 10; ++i) {
            tick += 100;
            _moveTo(tick);
        }
        vm.warp(block.timestamp + 600);
        vm.prank(KEEPER);
        vault.settle();
        return tick;
    }

    /// A curator who manages well beats par and its lazy twin (see VaultFixture._skilledEpoch); ends with a settle
    /// (carry shares to the curator).
    function _gain() internal {
        _moveTo(0);
        _opRecenter(120);
        int24 c = _floorTick();
        vm.prank(OP);
        backed.rebalance(c - 60, c + 300);
        for (int24 d = 100; d <= 300; d += 100) _moveTo(c + d);
        for (uint256 i; i < 10; ++i) _moveTo(c + (i % 2 == 0 ? int24(240) : int24(160)));
        _moveTo(c + 300);
        vm.prank(KEEPER);
        vault.settle();
    }

    /// A choppy flat market harvested by a static +-600 range: beats par by a lot, so it refills the bond from the
    /// excess, but the lazy twin of that same range is ahead of it, so no carry is paid.
    function _refill() internal {
        _opRecenter(600);
        for (uint256 i; i < 60; ++i) _moveTo(i % 2 == 0 ? int24(300) : int24(-300));
        _moveTo(0);
        vm.prank(KEEPER);
        vault.settle();
    }

    function _tok1() internal view returns (uint256) {
        return t1.balanceOf(address(backed));
    }
}

contract BackedCuratorTest is BackedBase {
    // ---------------------------------------------------------------------
    // creation
    // ---------------------------------------------------------------------

    function test_factoryUsesConfiguredVaultFactory() public {
        _deployBacked(2000, OP);
        assertEq(address(bf.vaultFactory()), address(vf));
        assertTrue(bf.isBacked(address(backed)));
    }

    /// The BackedCurator creates the vault through the unchanged live factory, so it is the curator and the vault is
    /// in the factory's registry; the backed factory registers it too.
    function test_createsVaultAsCurator() public {
        _deployBacked(2000, OP);
        assertEq(vault.curator(), address(backed));
        assertTrue(vf.isVault(address(vault)));
        assertTrue(bf.isBacked(address(backed)));
        assertEq(backed.operator(), OP);
        assertEq(backed.operatorCutBps(), 2000);
        assertEq(backed.name(), "Hurdle Backing: Test");
        assertEq(backed.symbol(), "hBACK");
        vm.expectRevert(bytes("CUT"));
        bf.create(key, 2000, 200, 50, 600, OP, 5001, "x");
    }

    // ---------------------------------------------------------------------
    // back + mint pricing
    // ---------------------------------------------------------------------

    function test_firstBackerOneToOne() public {
        _deployBacked(2000, OP);
        uint256 tokens = _back(B1, 1e18);
        assertEq(tokens, 1e18, "first backer not 1:1");
        assertEq(backed.balanceOf(B1), 1e18);
        assertEq(vault.bond(), 1e18, "bond not posted into the vault");
        assertEq(backed.totalBacked(), 1e18);
        assertEq(backed.bondPerToken(), 1e18);
        assertEq(_tok1(), 0, "contract holds no idle token1");
    }

    function test_secondBackerAtParIsOneToOne() public {
        _deployBacked(2000, OP);
        _back(B1, 1e18);
        assertEq(_back(B2, 3e18), 3e18);
        assertEq(backed.bondValue(), 4e18);
    }

    /// After a loss the bond is worth less per token, so a late backer gets MORE tokens for the same token1 and the
    /// existing backers' bond per token does not change when they join.
    function test_lateBackerAfterLoss() public {
        _deployBacked(2000, OP);
        _open(6e18);
        _loss(0);
        uint256 supply = backed.totalSupply();
        uint256 bv = backed.bondValue();
        assertLt(bv, 6e18, "scenario: no loss");
        assertLt(backed.bondPerToken(), 1e18, "bond per token did not fall");
        uint256 perBefore = backed.bondPerToken();
        uint256 tokens = backed.previewBack(1e18);
        assertEq(tokens, FullMath.mulDiv(1e18, supply, bv));
        assertGt(tokens, 1e18, "late backer after a loss should get more tokens");
        assertEq(_back(B2, 1e18), tokens);
        assertApproxEqRel(backed.bondPerToken(), perBefore, 1e12, "existing backers diluted");
    }

    /// A gain that refills the bond (recoup of the shortfall into bond shares) lifts bond per token, so a late backer
    /// gets FEWER tokens per token1 than the earlier one paid; pure carry never moves the price.
    function test_lateBackerAfterGain() public {
        _deployBacked(2000, OP);
        _open(6e18);
        _loss(0);
        uint256 perAfterLoss = backed.bondPerToken();
        uint256 tokensAfterLoss = backed.previewBack(1e18);
        assertGt(vault.deficit(), 0, "scenario: no deficit");
        for (uint256 i; i < 4 && vault.deficit() > 0; ++i) _refill();
        uint256 perAfterGain = backed.bondPerToken();
        assertGt(perAfterGain, perAfterLoss, "bond did not refill from excess");
        uint256 supply = backed.totalSupply();
        uint256 bv = backed.bondValue();
        uint256 tokens = _back(B2, 1e18);
        assertEq(tokens, FullMath.mulDiv(1e18, supply, bv), "gain price");
        assertLt(tokens, tokensAfterLoss, "late backer after a gain should get fewer tokens");
        assertApproxEqRel(backed.bondPerToken(), perAfterGain, 1e12, "existing backers diluted by the entry");
    }

    function test_cannotBackAfterFiring() public {
        _deployBacked(2000, OP);
        _open(0.6e18);
        _fireAndPark();
        _give(B2, 1e18);
        vm.prank(B2);
        vm.expectRevert(BackedCurator.VaultFired.selector);
        backed.back(1e18);
    }

    function test_zeroBackReverts() public {
        _deployBacked(2000, OP);
        vm.prank(B1);
        vm.expectRevert(BackedCurator.ZeroAmount.selector);
        backed.back(0);
    }

    // ---------------------------------------------------------------------
    // carry
    // ---------------------------------------------------------------------

    function _carryShares() internal view returns (uint256) {
        return vault.balanceOf(address(backed));
    }

    /// Operator gets operatorCutBps of the carry, backers the rest pro rata (1:3 here), claimed as underlying.
    function test_carrySplit() public {
        _deployBacked(2000, OP);
        _open(1e18); // OP holds 1e18 tokens
        _back(B1, 3e18);
        _gain();
        uint256 carry = _carryShares();
        assertGt(carry, 0, "scenario: no carry");
        assertEq(vault.bondShares(), 0, "carry must not be bond shares");
        uint256 opP = backed.pendingCarryShares(OP);
        uint256 b1P = backed.pendingCarryShares(B1);
        // operator: 20% cut + its 1/4 of the backers' 80%
        assertApproxEqAbs(opP, carry * 2000 / 10_000 + carry * 8000 / 10_000 / 4, 5, "operator share");
        assertApproxEqAbs(b1P, carry * 8000 / 10_000 * 3 / 4, 5, "backer share");
        assertLe(opP + b1P, carry);
        assertGt(backed.pendingCarry(B1), 0);

        uint256 t1Before = t1.balanceOf(B1);
        uint256 t0Before = t0.balanceOf(B1);
        vm.prank(B1);
        (uint256 a0, uint256 a1) = backed.claimCarry();
        assertEq(t1.balanceOf(B1) - t1Before, a1);
        assertEq(t0.balanceOf(B1) - t0Before, a0);
        assertGt(a0 + a1, 0, "claim paid nothing");
        assertEq(backed.pendingCarryShares(B1), 0);
        assertApproxEqAbs(_carryShares(), carry - b1P, 5, "claim burned the wrong shares");
        assertEq(_tok1(), 0, "claim left token1 in the contract");

        vm.prank(OP);
        backed.claimCarry();
        vm.prank(B1);
        vm.expectRevert(BackedCurator.NothingToClaim.selector);
        backed.claimCarry();
    }

    /// A transfer mid-period keeps accrual correct: the sender keeps what accrued before, the receiver earns only
    /// from the transfer on.
    function test_transferMidPeriodKeepsAccrual() public {
        _deployBacked(2000, OP);
        _open(1e18);
        _back(B1, 3e18);
        _gain();
        uint256 before1 = backed.pendingCarryShares(B1);
        assertGt(before1, 0);

        vm.prank(B1);
        backed.transfer(B2, 1.5e18); // half of B1's tokens
        assertApproxEqAbs(backed.pendingCarryShares(B1), before1, 2, "sender lost accrued carry");
        assertEq(backed.pendingCarryShares(B2), 0, "receiver got past carry");

        uint256 carry0 = _carryShares();
        _gain(); // a second period: B1 and B2 now hold 1.5e18 each
        uint256 gained = _carryShares() - carry0;
        assertGt(gained, 0, "scenario: no second carry");
        uint256 p1 = backed.pendingCarryShares(B1);
        uint256 p2 = backed.pendingCarryShares(B2);
        // each holds 1.5/4 of the backers' 80% of the new carry; B1 also keeps the first period
        assertApproxEqAbs(p2, gained * 8000 / 10_000 * 15 / 40, 10, "receiver share of period 2");
        assertApproxEqAbs(p1 - before1, p2, 10, "sender share of period 2");
    }

    function test_carryDoesNotMovePrice() public {
        _deployBacked(2000, OP);
        _open(1e18);
        uint256 per = backed.bondPerToken();
        _gain();
        assertGt(_carryShares(), 0);
        assertEq(backed.bondPerToken(), per, "carry changed the bond price");
    }

    // ---------------------------------------------------------------------
    // shortfall
    // ---------------------------------------------------------------------

    function test_shortfallReducesBondPerToken() public {
        _deployBacked(2000, OP);
        _open(3e18);
        _back(B1, 3e18);
        assertEq(backed.bondPerToken(), 1e18);
        uint256 bond0 = vault.bondValue();
        _loss(0);
        assertLt(vault.bondValue(), bond0, "vault bond did not pay");
        assertLt(backed.bondPerToken(), 1e18, "bond per token unchanged by shortfall");
        assertEq(backed.bondValue(), vault.bondValue());
        // pro rata: both backers' claims fell by the same ratio
        assertEq(backed.balanceOf(OP), backed.balanceOf(B1));
    }

    // ---------------------------------------------------------------------
    // firing -> reclaim -> redeem
    // ---------------------------------------------------------------------

    function _fireAndPark() internal {
        int24 tick;
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) tick = _loss(tick);
        assertTrue(vault.fired(), "never fired");
        for (uint256 i; i < 10; ++i) {
            vm.roll(block.number + 1);
            vm.warp(block.timestamp + 600);
            vault.rebalance(0, 0);
            uint256 snap = vm.snapshotState();
            (bool ok,) = address(backed).call(abi.encodeCall(BackedCurator.reclaim, ()));
            vm.revertToState(snap);
            if (ok) break;
        }
    }

    function test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties() public {
        _deployBacked(2000, OP);
        _open(0.6e18); // OP: 0.6e18 tokens
        _back(B1, 0.3e18);
        _back(B2, 0.1e18);
        uint256 supply = backed.totalSupply();
        // earn a little carry first so carry and bond shares are both exercised
        _gain();
        uint256 carryBefore = _carryShares();
        assertGt(carryBefore, 0, "scenario: no carry");
        _fireAndPark();

        // before reclaim the bond is locked: redeem is not available
        vm.prank(B1);
        vm.expectRevert(BackedCurator.NotReclaimed.selector);
        backed.redeem(1);

        vm.prank(KEEPER); // anyone
        backed.reclaim();
        assertTrue(backed.reclaimed());
        assertEq(vault.bond(), 0);
        assertEq(vault.bondShares(), 0);
        uint256 rTok = backed.returnedTokens();
        uint256 rSh = backed.returnedShares();
        vm.expectRevert(BackedCurator.AlreadyReclaimed.selector);
        backed.reclaim();
        assertGt(rTok + rSh, 0, "scenario: nothing returned");

        // returned bond shares are not carry
        assertApproxEqAbs(backed.pendingCarryShares(OP) + backed.pendingCarryShares(B1) + backed.pendingCarryShares(B2), _carryShares() - rSh, 20);

        // each backer redeems all tokens: payout proportional to tokens (within rounding)
        uint256 v1 = _payout(B1);
        uint256 v2 = _payout(B2);
        uint256 vo = _payout(OP);
        assertApproxEqRel(v1 * 6, vo * 3, 1e12, "B1 vs OP pro rata");
        assertApproxEqRel(v2 * 6, vo * 1, 1e12, "B2 vs OP pro rata");
        assertEq(backed.totalSupply(), 0);
        assertLe(backed.returnedTokens(), 2);
        assertLe(backed.returnedShares(), 2);

        // everyone claims carry; contract ends empty (dust only)
        vm.prank(B1);
        backed.claimCarry();
        vm.prank(B2);
        backed.claimCarry();
        vm.prank(OP);
        backed.claimCarry();
        assertLe(_tok1(), 3, "token1 left in contract");
        assertLe(t0.balanceOf(address(backed)), 3, "token0 left in contract");
        assertLe(_carryShares(), 1000, "vault shares left in contract");
        supply; // silence
    }

    function _payout(address who) internal returns (uint256 value) {
        uint256 b0 = t0.balanceOf(who);
        uint256 b1 = t1.balanceOf(who);
        uint256 bal = backed.balanceOf(who);
        vm.prank(who);
        (uint256 a0, uint256 a1) = backed.redeem(bal);
        assertEq(t0.balanceOf(who) - b0, a0);
        assertEq(t1.balanceOf(who) - b1, a1);
        // pool is ~1:1 so token0 and token1 add directly for the comparison
        value = a0 + a1;
    }

    // ---------------------------------------------------------------------
    // access control
    // ---------------------------------------------------------------------

    function test_nonOperatorCannotRebalance() public {
        _deployBacked(2000, OP);
        _open(1e18);
        int24 c = _floorTick();
        vm.startPrank(B1);
        vm.expectRevert(BackedCurator.NotOperator.selector);
        backed.rebalance(c - 120, c + 120);
        vm.expectRevert(BackedCurator.NotOperator.selector);
        backed.rebalance(c - 120, c + 120, 10_000);
        vm.expectRevert(BackedCurator.NotOperator.selector);
        backed.firstDeposit(1, 1, B1);
        vm.expectRevert(BackedCurator.NotOperator.selector);
        backed.transferOperator(B1);
        vm.stopPrank();
        // and nobody can call the vault's curator-only functions around the contract
        vm.prank(B1);
        vm.expectRevert(IHurdleVault.NotCurator.selector);
        vault.rebalance(c - 120, c + 120);
        vm.prank(OP);
        vm.expectRevert(IHurdleVault.NotCurator.selector);
        vault.postBond(1);
        // operator can, both overloads
        vm.startPrank(OP);
        backed.rebalance(c - 120, c + 120);
        backed.rebalance(c - 120, c + 120, 10_000);
        vm.stopPrank();
    }

    /// The operator holds no backing tokens: it steers the range and takes its cut, but cannot touch the bond,
    /// the backers' carry or the returned funds.
    function test_operatorCannotExtractBackerFunds() public {
        _deployBacked(2000, OP);
        _openBy(B1, 1e18); // B1 is the only backer; OP only operates
        _gain();
        uint256 carry = _carryShares();
        assertGt(carry, 0, "scenario: no carry");
        uint256 b1Pending = backed.pendingCarryShares(B1);
        uint256 opPending = backed.pendingCarryShares(OP);
        assertApproxEqAbs(opPending, carry * 2000 / 10_000, 3, "operator gets more than its cut");
        assertApproxEqAbs(b1Pending, carry * 8000 / 10_000, 3);
        assertEq(t1.balanceOf(OP) + t0.balanceOf(OP), 0);
        t0.transfer(OP, 1);
        t1.transfer(OP, 1);
        vm.startPrank(OP);
        t0.approve(address(backed), 1);
        t1.approve(address(backed), 1);
        vm.stopPrank();

        uint256 bond0 = vault.bondValue();
        vm.startPrank(OP);
        vm.expectRevert(BackedCurator.NotReclaimed.selector);
        backed.redeem(1);
        vm.expectRevert(HurdleVault.NotFirstDeposit.selector);
        backed.firstDeposit(1, 1, OP); // the vault allows one first deposit; a second cannot pull funds
        (uint256 a0, uint256 a1) = backed.claimCarry();
        vm.stopPrank();
        assertEq(vault.bondValue(), bond0, "operator moved the bond");
        assertApproxEqAbs(backed.pendingCarryShares(B1), b1Pending, 3, "operator took backer carry");
        // the operator's payout is its cut of the carry's value, nothing else
        uint256 cutValue = opPending * vault.nav() / vault.totalSupply();
        assertApproxEqRel(a0 + a1, cutValue, 1e16, "operator payout above its cut"); // 1%: the carry here is small
        assertEq(t1.balanceOf(OP) + t0.balanceOf(OP), a0 + a1 + 2);
    }

    function test_twoStepOperatorTransfer() public {
        _deployBacked(2000, OP);
        vm.prank(OP);
        backed.transferOperator(B1);
        assertEq(backed.operator(), OP, "changed before accept");
        vm.prank(B2);
        vm.expectRevert(BackedCurator.NotPendingOperator.selector);
        backed.acceptOperator();
        vm.prank(B1);
        backed.acceptOperator();
        assertEq(backed.operator(), B1);
        vm.prank(OP);
        vm.expectRevert(BackedCurator.NotOperator.selector);
        backed.transferOperator(OP);
    }

    /// Operator = address(0): a passive pool; the operator cut flows to backers and nobody can rebalance.
    function test_passivePoolNoOperator() public {
        _deployBacked(2000, address(0));
        _back(B1, 1e18);
        int24 c = _floorTick();
        vm.prank(B1);
        vm.expectRevert(BackedCurator.NotOperator.selector);
        backed.rebalance(c - 120, c + 120);
        assertEq(backed.operator(), address(0));
    }

    // ---------------------------------------------------------------------
    // top-up by backers
    // ---------------------------------------------------------------------

    /// After a shortfall the bond is below minBondBps of NAV: rebalances (and deposits, while a deficit is
    /// outstanding) are blocked until someone tops up. Any backer can: it reopens both.
    function test_backerTopUpReopens() public {
        _deployBacked(2000, OP);
        _open(1.2e18); // floor is 2% of 20e18 NAV = 0.4e18; one loss pays ~0.94e18, leaving ~0.26e18
        _loss(0);
        assertFalse(vault.fired(), "scenario: fired");
        assertGt(vault.deficit(), 0, "scenario: no deficit");
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 10);
        _fund(B3, address(vault), 100e18, 100e18);
        uint256 shares = vault.balanceOf(ALICE) / 10;
        vm.prank(B3);
        vm.expectRevert(HurdleVault.DeficitOutstanding.selector);
        vault.deposit(shares, 100e18, 100e18);

        // bond is below the floor: the operator cannot re-range
        int24 c = _floorTick();
        assertLt(vault.bondValue() * 10_000, uint256(200) * vault.nav(), "scenario: bond above floor");
        vm.prank(OP);
        vm.expectRevert(HurdleVault.BondBelowFloor.selector);
        backed.rebalance(c - 120, c + 120);

        _back(B2, vault.deficit() + 0.3e18); // a backer, not the operator, tops up

        vm.prank(B3);
        vault.deposit(shares, 100e18, 100e18);
        assertEq(vault.balanceOf(B3), shares, "deposit not reopened by a backer's top-up");
        vm.prank(OP);
        backed.rebalance(c - 120, c + 120);
    }
    /// A shortfall after carry: the vault locks some of its curator's free shares into the bond. Claims shrink
    /// pro rata with the shares actually held, so they can never exceed assets, and nobody can claim more than is there.
    function test_carryHaircutAfterShortfallStaysSolvent() public {
        _deployBacked(2000, OP);
        _open(3e18);
        _back(B1, 3e18);
        _gain();
        uint256 held0 = _carryShares();
        assertGt(held0, 0, "scenario: no carry");
        _loss(0);
        uint256 held1 = _carryShares();
        assertLt(held1, held0, "scenario: carry shares not locked into the bond");
        assertGt(vault.bondShares(), 0, "locked shares become bond");
        uint256 sum = backed.pendingCarryShares(OP) + backed.pendingCarryShares(B1);
        assertLe(sum, held1, "claims exceed assets");
        assertApproxEqAbs(sum, held1, 10, "claims should still add up to the shares held");
        vm.prank(B1);
        backed.claimCarry();
        vm.prank(OP);
        backed.claimCarry();
        assertLe(_carryShares(), 20);
    }
}
