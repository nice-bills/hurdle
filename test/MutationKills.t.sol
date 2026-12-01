// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {LiquidityAmounts} from "v4-core/test/utils/LiquidityAmounts.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {ParHistory} from "../src/ParHistory.sol";
import {BackedCurator} from "../src/BackedCurator.sol";
import {VaultFixture} from "./VaultFixture.sol";
import {BackedBase} from "./BackedCurator.t.sol";

/// Tests written from the survivors of script/mutation.sh (research/mutation.md): each one pins behaviour the older
/// suites left unchecked (an exact rounding direction, an exact boundary, a state variable nobody read back).
/// They assert what the code is documented to do, not what a particular mutant does.

contract MutationKillsVault is VaultFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant BOB = address(0xB0B);

    // ---- first deposit: a deposit worth exactly the dead shares mints nothing and must revert ------------------

    function test_firstDepositWorthExactlyDeadSharesReverts() public {
        HurdleVault v = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        _fund(CURATOR, address(v), 0, 1e18 + 2000);
        vm.startPrank(CURATOR);
        v.postBond(1e18);
        vm.expectRevert(IHurdleVault.ZeroShares.selector);
        v.firstDeposit(0, 1000, ALICE); // value == DEAD_SHARES: zero shares for the depositor
        uint256 shares = v.firstDeposit(0, 1001, ALICE); // one wei more mints exactly one share
        vm.stopPrank();
        assertEq(shares, 1);
    }

    // ---- in-kind deposit and withdraw round against the actor, never against the vault -------------------------

    /// deposit() pays the ceiling of the pro-rata idle balances; withdraw() receives the floor.
    function test_depositRoundsUpWithdrawRoundsDown() public {
        vault = _newVault(1e18); // 10e18 + 10e18 idle, 20e18 shares (incl. dead)
        _fund(BOB, address(vault), 10e18, 10e18);
        uint256 supply = vault.totalSupply();
        vm.prank(BOB);
        (uint256 a0, uint256 a1) = vault.deposit(3, 10e18, 10e18);
        assertEq(a0, FullMath.mulDivRoundingUp(10e18, 3, supply), "deposit amount0 not rounded up");
        assertEq(a1, FullMath.mulDivRoundingUp(10e18, 3, supply), "deposit amount1 not rounded up");
        assertEq(a0, 2, "scenario: 1.5 rounds up to 2");

        supply = vault.totalSupply();
        uint256 idle0 = MockERC20(Currency.unwrap(currency0)).balanceOf(address(vault));
        vm.prank(BOB);
        (uint256 w0, uint256 w1) = vault.withdraw(3);
        assertEq(w0, FullMath.mulDiv(idle0, 3, supply), "withdraw amount0 not rounded down");
        assertEq(w1, FullMath.mulDiv(idle0, 3, supply), "withdraw amount1 not rounded down");
        assertLt(w0, a0, "round trip must not profit");
    }

    /// The liquidity a deposit adds is rounded up too (the depositor pays for every unit it receives).
    function test_depositLiquidityRoundsUp() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        (,, uint128 liq0) = vault.position();
        uint256 supply = vault.totalSupply();
        assertGt((uint256(liq0) * 3) % supply, 0, "scenario: liquidity share is not an integer");
        _fund(BOB, address(vault), 10e18, 10e18);
        vm.prank(BOB);
        vault.deposit(3, 10e18, 10e18);
        (,, uint128 liq1) = vault.position();
        assertEq(uint256(liq1 - liq0), FullMath.mulDivRoundingUp(liq0, 3, supply), "liquidity not rounded up");
    }

    // ---- fee tier constants ----------------------------------------------------------------------------------------

    /// MAX_FEE_APR_BPS documents the 0.05% tier (it is not read by the math: the cap is feeBps x 16). The public constant
    /// and the cap a 500-pip vault actually applies must agree, and the cap must bind at exactly that APR.
    function test_publicFeeCapConstantMatchesTheAppliedCapAtTheFiveBpTier() public {
        (PoolKey memory k5,) = initPool(currency0, currency1, IHooks(address(hook)), 500, SPACING, SQRT_PRICE_1_1);
        HurdleVault v = new HurdleVault(manager, k5, CURATOR, 2000, 200, 50, 600);
        assertEq(v.maxFeeAprBps(), v.MAX_FEE_APR_BPS(), "documented cap != applied cap");
        uint160 s = TickMath.getSqrtPriceAtTick(0);
        uint256 nav0 = 1e18;
        uint256 b = v.benchmark(nav0, s, s, type(uint128).max, type(uint128).max, 3600); // fees far above the cap
        assertEq(b, nav0 + FullMath.mulDiv(nav0, 8000 * 3600, 10_000 * 365 days), "cap is not 80% APR");
    }

    // ---- the lazy twin rounds down (the hurdle never exceeds the exact value by rounding) ----------------------

    function test_lazyTwinRoundsDown() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        (, uint160 s0,,, uint256 n0) = vault.start();
        (int24 lo, int24 hi,) = vault.position();
        uint160 sa = TickMath.getSqrtPriceAtTick(lo);
        uint160 sb = TickMath.getSqrtPriceAtTick(hi);
        uint160 s1 = TickMath.getSqrtPriceAtTick(37);
        uint256 v0 = _refValue(s0, sa, sb);
        uint256 v1 = _refValue(s1, sa, sb);
        assertGt(mulmod(n0, v1, v0), 0, "scenario: the quotient is not an integer");
        assertEq(vault.lazyTwin(n0, s0, s1, 0, 0), FullMath.mulDiv(n0, v1, v0), "twin not rounded down");
    }

    function _refValue(uint160 s, uint160 sa, uint160 sb) internal pure returns (uint256) {
        (uint256 a0, uint256 a1) = LiquidityAmounts.getAmountsForLiquidity(s, sa, sb, 1e27);
        return FullMath.mulDiv(FullMath.mulDiv(a0, s, 1 << 96), s, 1 << 96) + a1;
    }

    // ---- NAV growth alone never fires the curator ---------------------------------------------------------------

    /// The bond falls under half the floor only because the held token doubled in value, with no shortfall paid.
    /// Documented: "beating par never fires the curator"; firing needs a payout (paid > 0).
    function test_navGrowthWithoutAShortfallDoesNotFire() public {
        vault = _newVault(0.41e18); // 2.05% of NAV: just above the 2% floor at deposit
        _moveTo(12_000); // token0 x3.3: NAV ~43e18, the bond is now ~0.95% of it, under half the floor
        assertLt(vault.bondValue() * 20_000, uint256(vault.minBondBps()) * vault.nav(), "scenario: bond under half the floor");
        (, uint256 bench,, uint256 paid) = _settled(vault);
        assertEq(paid, 0, "scenario: no shortfall");
        assertGt(bench, 0);
        assertFalse(vault.fired(), "NAV growth alone fired the curator");
        assertEq(vault.bond(), 0.41e18, "bond touched");
    }

    // ---- reclaimBond opens exactly one epoch after firing -------------------------------------------------------

    function test_reclaimBondOpensExactlyAnEpochAfterFiring() public {
        vault = _newVault(0.6e18, 50, 6 hours);
        int24 tick;
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) {
            _recenter(vault, 120);
            for (uint256 i; i < 10; ++i) {
                tick += 100;
                _moveTo(tick);
            }
            vm.warp(vault.epochStart() + vault.epochSeconds());
            vault.settle();
        }
        assertTrue(vault.fired(), "never fired");
        for (uint256 i; i < 40; ++i) { // finish the park without letting a whole epoch pass
            vm.roll(block.number + 1);
            vm.warp(block.timestamp + 60);
            (bool ok, bytes memory ret) =
                address(vault).call(abi.encodeWithSignature("rebalance(int24,int24)", int24(0), int24(0)));
            if (!ok && bytes4(ret) == HurdleVault.AlreadyParked.selector) break;
        }
        uint256 openAt = uint256(vault.firedAt()) + vault.epochSeconds();
        assertLt(block.timestamp, openAt, "scenario: parked within the epoch");
        vm.prank(CURATOR);
        vm.expectRevert(HurdleVault.EpochNotOver.selector);
        vault.reclaimBond();
        vm.warp(openAt - 1);
        vm.prank(CURATOR);
        vm.expectRevert(HurdleVault.EpochNotOver.selector);
        vault.reclaimBond();
        vm.warp(openAt); // exactly firedAt + epochSeconds
        vm.prank(CURATOR);
        vault.reclaimBond();
        assertEq(vault.bond(), 0);
    }

    // ---- rebalance gate: 10-min and 30-min TWAP may differ by exactly 4 x maxTickDeviation ----------------------

    /// Hold tick 0, jump to 300, wait 10 minutes: the 10-min TWAP is 300, the 30-min TWAP is 100, so they differ by
    /// exactly MAX_REBALANCES_PER_EPOCH x maxTickDeviation = 200. That is allowed; one tick more is not.
    function test_rebalanceGateAllowsExactlyTheLimit() public {
        vault = _newVault(1e18);
        _moveTo(0);
        _jumpAndWait(300);
        int24 t10 = hook.consult(key.toId(), 600);
        int24 t30 = hook.twapTick(key.toId());
        assertEq(int256(t10 - t30), 200, "scenario: gap is exactly the limit");
        int24 c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c - 120, c + 120); // must not revert PriceDeviation
    }

    function test_rebalanceGateRefusesOneTickBeyondTheLimit() public {
        vault = _newVault(1e18);
        _moveTo(0);
        _jumpAndWait(303);
        int256 gap = int256(hook.consult(key.toId(), 600)) - int256(hook.twapTick(key.toId()));
        assertEq(gap, 202, "scenario: gap beyond the limit");
        int24 c = _floorTick();
        vm.prank(CURATOR);
        vm.expectRevert(HurdleVault.PriceDeviation.selector);
        vault.rebalance(c - 120, c + 120);
    }

    function _jumpAndWait(int24 tick) internal {
        uint160 target = TickMath.getSqrtPriceAtTick(tick);
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), target), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 600);
    }

    // ---- the settler bounty is for third parties only ------------------------------------------------------------

    function _settledEvents(address caller) internal returns (bool paidSettler, uint256 carry) {
        vm.recordLogs();
        vm.prank(caller);
        vault.settle();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(vault)) continue;
            if (logs[i].topics[0] == IHurdleVault.SettlerPaid.selector) paidSettler = true;
            if (logs[i].topics[0] == IHurdleVault.Settled.selector) {
                (, , carry,,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
            }
        }
    }

    function test_curatorSettlingItselfPaysNoSettlerBounty() public {
        vault = _newVault(1e18);
        _skilledEpoch(vault);
        uint256 snap = vm.snapshotState();
        (bool byCurator, uint256 carry) = _settledEvents(CURATOR);
        assertGt(carry, 0, "scenario: carry");
        assertFalse(byCurator, "the curator paid itself a bounty");
        uint256 curatorAlone = vault.balanceOf(CURATOR);
        assertGt(curatorAlone, 0);
        vm.revertToState(snap);
        (bool byKeeper,) = _settledEvents(address(0xEE));
        assertTrue(byKeeper, "a third-party settler is paid");
        uint256 bounty = vault.balanceOf(address(0xEE));
        assertGt(bounty, 0);
        assertEq(bounty + vault.balanceOf(CURATOR), curatorAlone, "the bounty comes out of the curator's carry, nobody else's");
        assertEq(bounty, FullMath.mulDiv(curatorAlone, 500, 10_000), "bounty is 5% of the carry shares");
    }

    // ---- mid-epoch exit: the carry a withdrawer pays, to the wei -------------------------------------------------

    /// A mid-epoch exit while ahead of par and of its twin, with part of an earlier shortfall still open: the
    /// recoup and carry shares are checked against the documented formulas to the wei (the older tests allow 10 wei).
    function test_crystallizeMatchesTheFormulaExactly() public {
        vault = _newVault(6e18, 50, 1 days);
        _fund(BOB, address(vault), 11e18, 11e18);
        uint256 aliceShares = vault.balanceOf(ALICE);
        vm.prank(BOB);
        vault.deposit(aliceShares, 11e18, 11e18);
        _skilledEpoch(vault);
        // Stand in for an earlier shortfall the curator has not yet earned back (storage slot 5 = deficit).
        vm.store(address(vault), bytes32(uint256(5)), bytes32(uint256(3e16)));
        vm.prank(ALICE);
        vault.withdraw(1); // realize fees; no time passes before BOB's withdraw below

        uint256 shares = vault.balanceOf(BOB) / 2 + 1; // an odd amount: nothing divides evenly
        (uint256 paidShares, uint256 toBond) = _expectedCrystallize(shares);
        uint256 curator0 = vault.balanceOf(CURATOR);
        uint256 bondShares0 = vault.bondShares();
        vm.prank(BOB);
        vault.withdraw(shares);
        assertGt(toBond, 0, "scenario: recoup");
        assertGt(paidShares - toBond, 0, "scenario: carry");
        assertEq(vault.bondShares() - bondShares0, toBond, "recoup shares");
        assertEq(vault.balanceOf(CURATOR) - curator0, paidShares - toBond, "carry shares");
    }

    function _benchAndGap(uint160 s) internal view returns (uint256 bench, uint256 gap) {
        (uint256 d0, uint256 d1) = _dfg();
        (uint64 ts, uint160 s0,,, uint256 n0) = vault.start();
        bench = vault.benchmark(n0, s0, s, d0, d1, block.timestamp - ts);
        uint256 twin = vault.lazyTwin(n0, s0, s, d0, d1);
        gap = twin > bench ? twin - bench : 0;
    }

    function _dfg() internal view returns (uint256 d0, uint256 d1) {
        (,, uint256 f0, uint256 f1,) = vault.start();
        (uint256 g0, uint256 g1) = hook.referenceFeeGrowth(key.toId());
        unchecked {
            (d0, d1) = (g0 - f0, g1 - f1);
        }
    }

    function _expectedCrystallize(uint256 shares) internal view returns (uint256 paidShares, uint256 toBond) {
        uint160 s = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        uint256 navNow = vault.navAt(s);
        (uint256 benchNow, uint256 gap) = _benchAndGap(s);
        assertGt(navNow, benchNow, "scenario: ahead of par");
        uint256 t = vault.totalSupply();
        uint256 excl = vault.bondShares() + vault.balanceOf(CURATOR);
        uint256 excess = FullMath.mulDiv(navNow - benchNow, shares, t);
        uint256 owed = FullMath.mulDiv(vault.deficit(), shares, t - excl);
        uint256 recoup = excess < owed ? excess : owed;
        uint256 g = FullMath.mulDiv(gap, shares, t);
        uint256 rest = excess - recoup;
        uint256 carry = rest > g ? FullMath.mulDiv(rest - g, 2000, 10_000) : 0;
        uint256 take = recoup + carry;
        paidShares = FullMath.mulDivRoundingUp(take, t, navNow);
        toBond = FullMath.mulDiv(paidShares, recoup, take);
    }
}

contract MutationKillsParHistory is VaultFixture {
    using PoolIdLibrary for PoolKey;

    ParHistory par;
    PoolId id;

    function setUp() public override {
        super.setUp();
        par = new ParHistory(600, 8);
        id = key.toId();
    }

    function _wash(int256 amt) internal {
        swapRouter.swap(key, IPoolManager.SwapParams(true, -amt, TickMath.MIN_SQRT_PRICE + 1), PoolSwapTest.TestSettings(false, false), ZERO_BYTES);
        swapRouter.swap(key, IPoolManager.SwapParams(false, -amt * 2, TickMath.MAX_SQRT_PRICE - 1), PoolSwapTest.TestSettings(false, false), ZERO_BYTES);
    }

    function test_pokeIsAllowedExactlyAtTheIntervalAndDueSaysSo() public {
        par.poke(key);
        vm.warp(block.timestamp + 599);
        assertFalse(par.due(key), "due one second early");
        vm.warp(block.timestamp + 1); // exactly MIN_INTERVAL
        assertTrue(par.due(key), "not due at exactly MIN_INTERVAL");
        par.poke(key); // must not revert TooSoon
        assertEq(par.count(id), 2);
    }

    /// Index falls between two checkpoints: a time in between interpolates linearly downwards.
    function test_parIndexInterpolatesDownwardsBetweenCheckpoints() public {
        par.poke(key);
        _moveTo(-600);
        par.poke(key);
        ParHistory.Checkpoint memory a = par.checkpointAt(id, 0);
        ParHistory.Checkpoint memory b = par.checkpointAt(id, 1);
        assertLt(b.index, a.index, "scenario: par fell");
        uint256 dt = b.timestamp - a.timestamp;
        uint256 el = dt / 3;
        assertEq(par.parIndexAt(id, a.timestamp + el), a.index - FullMath.mulDiv(a.index - b.index, el, dt));
        assertEq(par.parIndexAt(id, a.timestamp + dt / 2), a.index - FullMath.mulDiv(a.index - b.index, dt / 2, dt));
    }

    /// The index chain equals HurdleVault.benchmark for the same window, whatever the starting fee growth: both fee
    /// deltas are differences (not totals), and the cap is the vault's 365-day APR.
    function _indexEqualsVaultBenchmark(int256 firstWash, int256 secondWash) internal returns (bool capBinds) {
        HurdleVault v = _newVault(1e18);
        vm.roll(block.number + 1);
        _wash(firstWash); // fee growth in both tokens before the first checkpoint
        vm.warp(block.timestamp + 700);
        vm.roll(block.number + 1);
        par.poke(key);
        _wash(secondWash);
        vm.warp(block.timestamp + 700);
        vm.roll(block.number + 1);
        par.poke(key);
        ParHistory.Checkpoint memory a = par.checkpointAt(id, 0);
        ParHistory.Checkpoint memory b = par.checkpointAt(id, 1);
        assertGt(a.feeGrowth0X128, 0, "scenario: fee growth0 at the start");
        assertGt(a.feeGrowth1X128, 0, "scenario: fee growth1 at the start");
        uint256 dt = b.timestamp - a.timestamp;
        uint160 sa = TickMath.getSqrtPriceAtTick(a.tick);
        uint160 sb = TickMath.getSqrtPriceAtTick(b.tick);
        uint256 d0 = b.feeGrowth0X128 - a.feeGrowth0X128;
        uint256 d1 = b.feeGrowth1X128 - a.feeGrowth1X128;
        uint256 w = v.benchmark(1e18, sa, sb, d0, d1, dt);
        assertEq(uint256(b.index), FullMath.mulDiv(a.index, w, 1e18), "ParHistory index != vault benchmark");
        capBinds = v.benchmark(1e18, sa, sb, d0, d1, dt * 1000) > w;
    }

    function test_indexEqualsVaultBenchmarkWhenTheCapBinds() public {
        assertTrue(_indexEqualsVaultBenchmark(30e18, 300e18), "scenario: the fee cap does not bind");
    }

    function test_indexEqualsVaultBenchmarkWhenTheCapDoesNotBind() public {
        assertFalse(_indexEqualsVaultBenchmark(30e18, 2e18), "scenario: the fee cap binds");
    }
}

contract MutationKillsBacked is BackedBase {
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

    // ---- ERC20 behaviour of the backing token ----------------------------------------------------------------------

    function test_allowanceSemantics() public {
        _deployBacked(2000, OP);
        _open(1e18);
        _back(B1, 3e18);
        vm.prank(B1);
        backed.approve(B2, type(uint256).max);
        vm.prank(B2);
        backed.transferFrom(B1, B3, 1e18);
        assertEq(backed.allowance(B1, B2), type(uint256).max, "infinite allowance was spent");
        vm.prank(B1);
        backed.approve(B2, 100);
        vm.prank(B2);
        backed.transferFrom(B1, B3, 40);
        assertEq(backed.allowance(B1, B2), 60, "finite allowance not spent");
        vm.prank(B2);
        vm.expectRevert();
        backed.transferFrom(B1, B3, 61);
    }

    function test_cannotTransferToZeroOrToTheContract() public {
        _deployBacked(2000, OP);
        _open(1e18);
        vm.startPrank(OP);
        vm.expectRevert(BackedCurator.BadReceiver.selector);
        backed.transfer(address(0), 1);
        vm.expectRevert(BackedCurator.BadReceiver.selector);
        backed.transfer(address(backed), 1);
        vm.stopPrank();
    }

    function test_operatorCutBoundary() public {
        _deployBacked(5000, OP); // exactly 50% is allowed
        assertEq(backed.operatorCutBps(), 5000);
        vm.expectRevert();
        bf.create(key, 2000, 200, 50, 600, OP, 5001, "x");
    }

    // ---- carry bookkeeping ---------------------------------------------------------------------------------------

    /// The operator's cut is the floor of u x cut (backers get the dust), and the claim burns the floor of the units' share.
    function test_carryUnitsRoundDownAndStateTracksTheVault() public {
        _deployBacked(3333, OP);
        _open(1e18);
        _back(B1, 3e18 + 7);
        _gain();
        uint256 d = vault.balanceOf(address(backed));
        assertGt(d, 0, "scenario: carry");
        assertGt((d * 3333) % 10_000, 0, "scenario: the cut is not an integer");
        _back(B2, 1e18); // any entry point syncs the accounting
        assertEq(backed.operatorUnits(), d * 3333 / 10_000, "operator units not rounded down");

        uint256 pending = backed.pendingCarryShares(B1);
        uint256 before = vault.balanceOf(address(backed));
        vm.prank(B1);
        backed.claimCarry();
        assertEq(before - vault.balanceOf(address(backed)), pending, "claim burned a different share count than pending");
        assertEq(backed.carryShares(), vault.balanceOf(address(backed)) - backed.returnedShares(), "carryShares stale after a claim");
    }

    /// After a loss locks some carry shares into the bond, new carry is still split by value: a backer who joins
    /// after the loss gets its pro-rata slice of the new carry and none of the old.
    function test_newCarryAfterALossIsWeightedByValue() public {
        _deployBacked(2000, OP);
        _open(1e18);
        _back(B1, 1e18);
        _gain();
        int24 tick = _floorTick();
        _back(B3, 1e15); // sync: the first carry is booked as units before the loss shrinks it
        tick = _loss(tick); // the bond pays; some of the curator's free shares are locked into bond shares
        assertLt(vault.balanceOf(address(backed)), backed.carryUnits(), "scenario: the loss shrank the carry below its units");
        _back(B2, 2e18); // joins after the loss: accrual starts now
        uint256 pend0 = backed.pendingCarryShares(B2);
        assertEq(pend0, 0, "late backer got old carry");
        uint256 c0 = vault.balanceOf(address(backed));
        for (uint256 i; i < 4 && vault.balanceOf(address(backed)) <= c0; ++i) _gain();
        uint256 gained = vault.balanceOf(address(backed)) - c0;
        assertGt(gained, 0, "scenario: second carry");
        uint256 sup = backed.totalSupply();
        uint256 expected = gained * 8000 / 10_000 * backed.balanceOf(B2) / sup;
        assertApproxEqRel(backed.pendingCarryShares(B2), expected, 1e11, "late backer's slice of the new carry");
        // and a claim burns the floor of the units' share, not the ceiling
        uint256 pending = backed.pendingCarryShares(B1);
        uint256 before = vault.balanceOf(address(backed));
        vm.prank(B1);
        backed.claimCarry();
        assertEq(before - vault.balanceOf(address(backed)), pending, "claim burned more than the floor share");
    }

    function test_renouncingHandsTheOperatorsAccruedCutToBackers() public {
        _deployBacked(2000, OP);
        _open(1e18);
        _back(B1, 1e18);
        _gain();
        uint256 carry = vault.balanceOf(address(backed));
        vm.prank(OP);
        backed.transferOperator(address(0));
        assertEq(backed.operatorUnits(), 0, "operator units survive renouncing");
        uint256 total = backed.pendingCarryShares(OP) + backed.pendingCarryShares(B1);
        assertApproxEqAbs(total, carry, 5, "renounced cut is lost to everyone");
    }

    // ---- after firing: reclaim and redeem ---------------------------------------------------------------------------

    /// Fire with a bond that is not wiped out: some bond tokens come back to the backers.
    function _fireLeavingBondTokens() internal {
        int24 tick;
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) {
            _opRecenter(120);
            for (uint256 i; i < 5; ++i) {
                tick += 100;
                _moveTo(tick);
            }
            vm.warp(block.timestamp + 600);
            vm.prank(KEEPER);
            vault.settle();
        }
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

    function test_redeemOfReturnedTokensRoundsDownAndDecrements() public {
        _deployBacked(2000, OP);
        _open(0.6e18);
        _back(B1, 0.3e18 + 1);
        _back(B2, 0.1e18 + 3);
        _fireLeavingBondTokens();
        backed.reclaim();
        uint256 rTok = backed.returnedTokens();
        assertGt(rTok, 0, "scenario: tokens returned");
        // bondValue counts the returned tokens (and shares)
        assertEq(
            backed.bondValue(),
            vault.bondValue() + rTok + FullMath.mulDiv(backed.returnedShares(), vault.nav(), vault.totalSupply())
        );

        uint256 sup = backed.totalSupply();
        uint256 amt = backed.balanceOf(B1) - 1; // odd amount
        assertGt(mulmod(rTok, amt, sup), 0, "scenario: not divisible");
        uint256 t1Before = t1.balanceOf(B1);
        vm.prank(B1);
        backed.redeem(amt);
        assertEq(backed.returnedTokens(), rTok - FullMath.mulDiv(rTok, amt, sup), "returned tokens after first redeem");
        assertGe(t1.balanceOf(B1) - t1Before, FullMath.mulDiv(rTok, amt, sup), "paid less than the floor share");

        // a second redeemer is paid from what is left, pro rata of the remaining supply
        rTok = backed.returnedTokens();
        sup = backed.totalSupply();
        amt = backed.balanceOf(B2);
        vm.prank(B2);
        backed.redeem(amt);
        assertEq(backed.returnedTokens(), rTok - FullMath.mulDiv(rTok, amt, sup), "returned tokens after second redeem");
    }

    function test_redeemOfReturnedSharesRoundsDownAndDecrements() public {
        _deployBacked(2000, OP);
        _open(0.6e18);
        _back(B1, 0.3e18 + 1);
        _back(B2, 0.1e18 + 3);
        _gain();
        _fireAndPark();
        backed.reclaim();
        uint256 rSh = backed.returnedShares();
        assertGt(rSh, 0, "scenario: shares returned");
        uint256 sup = backed.totalSupply();
        uint256 amt = backed.balanceOf(B1) - 1;
        assertGt(mulmod(rSh, amt, sup), 0, "scenario: not divisible");
        vm.prank(B1);
        backed.redeem(amt);
        assertEq(backed.returnedShares(), rSh - FullMath.mulDiv(rSh, amt, sup), "returned shares after first redeem");
    }
}
