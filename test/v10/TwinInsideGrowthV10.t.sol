// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary, PoolId} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {LiquidityAmounts} from "v4-core/test/utils/LiquidityAmounts.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {VaultFixtureV10} from "./VaultFixtureV10.sol";

/// v10: the carry hurdle's lazy twin is credited the fees its range really earned (the pool's fee growth INSIDE the
/// twin range), not the pool-wide growth v9 credited (research/v10-design.md). These tests check the credit against an
/// independent reading of the pool, that the twin's ticks survive the vault leaving the range (the pin), that narrowing
/// mid-epoch keeps what the wider range earned, and what a same-block wash can and cannot do to the hurdle.
contract TwinInsideGrowthTestV10 is VaultFixtureV10 {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 constant Q96 = 1 << 96;
    uint256 constant REF = 1e27;

    function _chop(int24 centre, int24 amp, uint256 n) internal {
        for (uint256 i; i < n; ++i) _moveTo(i % 2 == 0 ? centre + amp : centre - amp);
        _moveTo(centre);
    }

    /// Value in token1 of `l` liquidity of [lo, hi] at tick `t`, plus the fees `g0`/`g1` (X128 per unit) on it.
    function _refTwin(int24 lo, int24 hi, int24 t, uint256 g0, uint256 g1) internal pure returns (uint256) {
        uint160 s = TickMath.getSqrtPriceAtTick(t);
        (uint256 a0, uint256 a1) = LiquidityAmounts.getAmountsForLiquidity(
            s, TickMath.getSqrtPriceAtTick(lo), TickMath.getSqrtPriceAtTick(hi), uint128(REF)
        );
        a0 += FullMath.mulDiv(REF, g0, 1 << 128);
        a1 += FullMath.mulDiv(REF, g1, 1 << 128);
        return FullMath.mulDiv(FullMath.mulDiv(a0, s, Q96), s, Q96) + a1;
    }

    /// The twin an independent reader computes: the vault's epoch-start NAV scaled by (range value at the end price
    /// plus the fee growth inside the range since `in0/in1`, capped at the pool-wide growth) over the range value at
    /// the start price. `extra0/1`: growth the twin banked from a wider range before a narrowing.
    function _expectedTwin(int24 lo, int24 hi, uint256 in0, uint256 in1, uint256 extra0, uint256 extra1)
        internal
        view
        returns (uint256 expected, uint256 insideShare)
    {
        uint256 g0;
        uint256 g1;
        (g0, g1, insideShare) = _credit(lo, hi, in0, in1, extra0, extra1);
        (, uint160 s0,,, uint256 n) = vault.start();
        expected = FullMath.mulDiv(
            n,
            _refTwin(lo, hi, hook.twapTick(key.toId()), g0, g1),
            _refTwin(lo, hi, TickMath.getTickAtSqrtPrice(s0), 0, 0)
        );
    }

    /// The growth credited: inside growth since the snapshot (plus what a wider range banked), capped at pool-wide.
    function _credit(int24 lo, int24 hi, uint256 in0, uint256 in1, uint256 extra0, uint256 extra1)
        internal
        view
        returns (uint256 g0, uint256 g1, uint256 insideShare)
    {
        PoolId id = key.toId();
        (,, uint256 f0, uint256 f1,) = vault.start();
        (uint256 r0, uint256 r1) = hook.referenceFeeGrowth(id);
        (g0, g1) = manager.getFeeGrowthInside(id, lo, hi);
        unchecked {
            g0 = g0 - in0 + extra0;
            g1 = g1 - in1 + extra1;
            if (g0 > r0 - f0) g0 = r0 - f0;
            if (g1 > r1 - f1) g1 = r1 - f1;
            insideShare = (r0 - f0) == 0 ? 0 : g0 * 1e4 / (r0 - f0);
        }
    }

    function _twinNow() internal view returns (uint256) {
        PoolId id = key.toId();
        (, uint160 s0, uint256 f0, uint256 f1, uint256 n) = vault.start();
        (uint256 g0, uint256 g1) = hook.referenceFeeGrowth(id);
        uint160 s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(id));
        unchecked {
            return vault.lazyTwin(n, s0, s1, g0 - f0, g1 - f1);
        }
    }

    // ---------------------------------------------------------------------
    // 1. the twin earns only what its range earned
    // ---------------------------------------------------------------------

    /// Hours spent out of the twin's range earn it nothing: its credit is the pool's growth inside the range, well
    /// under the pool-wide growth v9 credited, and equals an independent reading of the pool.
    function test_twinIsCreditedOnlyForHoursInRange() public {
        vault = _newVault(1e18, 50, 30 days);
        _recenter(vault, 120);
        (int24 lo, int24 hi,) = vault.position();
        (uint256 in0, uint256 in1) = manager.getFeeGrowthInside(key.toId(), lo, hi);
        _chop(0, 60, 6); // in range
        _moveTo(900); // out of range, and stays there
        _chop(900, 60, 14); // fees the twin range does not earn
        _moveTo(0);
        vm.warp(block.timestamp + 600);
        (uint256 expected, uint256 share) = _expectedTwin(lo, hi, in0, in1, 0, 0);
        assertLt(share, 9000, "scenario: the twin was out of range for most of the fees");
        assertGt(share, 0, "scenario: and in range for some");
        assertApproxEqRel(_twinNow(), expected, 1e12, "twin is not the inside-growth twin");
    }

    /// A vault in range the whole epoch is its own twin and earns the pool-wide growth: inside == pool-wide.
    function test_alwaysInRangeTwinEqualsPoolWide() public {
        vault = _newVault(1e18, 50, 30 days);
        _recenter(vault, 600);
        (int24 lo, int24 hi,) = vault.position();
        (uint256 in0, uint256 in1) = manager.getFeeGrowthInside(key.toId(), lo, hi);
        _chop(0, 60, 20);
        vm.warp(block.timestamp + 600);
        (uint256 expected, uint256 share) = _expectedTwin(lo, hi, in0, in1, 0, 0);
        assertApproxEqAbs(share, 1e4, 1, "in range for every fee");
        assertApproxEqRel(_twinNow(), expected, 1e12);
    }

    // ---------------------------------------------------------------------
    // 2. the twin's ticks survive the vault leaving its range (the pin)
    // ---------------------------------------------------------------------

    /// The vault re-ranges away from the twin range, which was its only holder: v4 would clear the ticks and the
    /// twin's history with them. The pin keeps them, so the twin keeps earning while the vault is elsewhere.
    function test_twinTicksSurviveTheVaultLeaving() public {
        vault = _newVault(1e18, 50, 30 days);
        _recenter(vault, 120);
        (int24 lo, int24 hi,) = vault.position();
        (uint256 in0, uint256 in1) = manager.getFeeGrowthInside(key.toId(), lo, hi);
        _chop(0, 60, 6);
        int24 c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c + 300, c + 900); // away from the twin range
        (uint128 grossLo,) = manager.getTickLiquidity(key.toId(), lo);
        (uint128 grossHi,) = manager.getTickLiquidity(key.toId(), hi);
        assertEq(grossLo, 1, "twin lower tick was cleared");
        assertEq(grossHi, 1, "twin upper tick was cleared");
        _chop(0, 60, 10); // the twin range keeps earning, the vault does not
        vm.warp(block.timestamp + 600);
        (uint256 expected, uint256 share) = _expectedTwin(lo, hi, in0, in1, 0, 0);
        assertGt(share, 5000, "scenario: the twin earned most fees after the vault left");
        assertApproxEqRel(_twinNow(), expected, 1e12, "twin lost its history when the vault left");
    }

    /// The pin follows the twin: a new epoch moves the twin to the vault's range, and the stale pin is removed at
    /// the next rebalance, so at most one extra range is ever initialized.
    function test_stalePinIsRemoved() public {
        vault = _newVault(1e18, 50, 30 days);
        _recenter(vault, 120);
        (int24 lo, int24 hi,) = vault.position();
        int24 c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c + 300, c + 900);
        (uint128 g,) = manager.getTickLiquidity(key.toId(), lo);
        assertEq(g, 1, "pinned");
        vm.warp(block.timestamp + 31 days);
        vault.settle(); // the twin is now the vault's own range
        _moveTo(c);
        c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c - 360, c + 420);
        (g,) = manager.getTickLiquidity(key.toId(), lo);
        assertEq(g, 0, "stale pin left behind (lower)");
        (g,) = manager.getTickLiquidity(key.toId(), hi);
        assertEq(g, 0, "stale pin left behind (upper)");
    }

    // ---------------------------------------------------------------------
    // 3. narrowing mid-epoch
    // ---------------------------------------------------------------------

    /// Narrowing mid-epoch: the twin keeps what the wide range earned up to then and the narrow range earns from
    /// there. Never rewarded: the wide part is at least what the narrow range would have earned inside it.
    function test_narrowingKeepsWhatTheWideRangeEarned() public {
        vault = _newVault(1e18, 50, 30 days);
        _recenter(vault, 1200);
        (int24 wlo, int24 whi,) = vault.position();
        (uint256 w0, uint256 w1) = manager.getFeeGrowthInside(key.toId(), wlo, whi);
        _chop(0, 300, 6); // earns in the wide range, partly outside the narrow one
        (uint256 a0, uint256 a1) = manager.getFeeGrowthInside(key.toId(), wlo, whi);
        _recenter(vault, 120);
        (int24 nlo, int24 nhi,) = vault.position();
        (uint256 n0, uint256 n1) = manager.getFeeGrowthInside(key.toId(), nlo, nhi);
        _chop(0, 60, 10);
        vm.warp(block.timestamp + 600);
        unchecked {
            (uint256 expected,) = _expectedTwin(nlo, nhi, n0, n1, a0 - w0, a1 - w1);
            assertApproxEqRel(_twinNow(), expected, 1e12, "narrowing lost or invented fees");
        }
    }

    // ---------------------------------------------------------------------
    // 4. same-block wash
    // ---------------------------------------------------------------------

    /// Same-block wash: sell token0 then buy it back to the starting price, within one block.
    function _wash() internal {
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(true, -int256(30e18), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
    }

    /// Same-block wash of `amount` token0 inside the current range (sell, then buy back to the starting price).
    function _washIn(uint256 amount) internal {
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(true, -int256(amount), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
    }

    function _bal() internal view returns (uint256, uint256) {
        return (
            MockERC20(Currency.unwrap(currency0)).balanceOf(address(this)),
            MockERC20(Currency.unwrap(currency1)).balanceOf(address(this))
        );
    }

    /// What this contract's holdings lost between two balance readings, in token1 at `s`.
    function _lost(uint256 b0, uint256 b1, uint160 s) internal view returns (uint256) {
        (uint256 c0, uint256 c1) = _bal();
        int256 d0 = int256(b0) - int256(c0);
        int256 d1 = int256(b1) - int256(c1);
        int256 loss = d0 * int256(FullMath.mulDiv(FullMath.mulDiv(1e18, s, Q96), s, Q96)) / 1e18 + d1;
        return loss > 0 ? uint256(loss) : 0;
    }

    function _par() internal view returns (uint256) {
        PoolId id = key.toId();
        (, uint160 s0, uint256 f0, uint256 f1, uint256 n) = vault.start();
        (uint256 g0, uint256 g1) = hook.referenceFeeGrowth(id);
        uint160 s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(id));
        unchecked {
            return vault.benchmark(n, s0, s1, g0 - f0, g1 - f1);
        }
    }

    /// A wash in the same block cannot move par (block-open fee growth), and can only lift the twin, never lower
    /// it: a curator cannot wash its hurdle down.
    function test_sameBlockWashCannotLowerTheHurdleAndLeavesParAlone() public {
        vault = _newVault(1e18);
        _skilledEpoch(vault);
        vm.roll(block.number + 1);
        uint256 parBefore = _par();
        uint256 twinBefore = _twinNow();
        _wash(); // the block's first swap writes the snapshot; the wash happens after it
        (uint256 g0Live,) = manager.getFeeGrowthGlobals(key.toId());
        (uint256 g0Ref,) = hook.referenceFeeGrowth(key.toId());
        assertGt(g0Live, g0Ref, "wash did not raise live fee growth");
        assertEq(_par(), parBefore, "wash lifted par");
        assertGe(_twinNow(), twinBefore, "wash lowered the twin");
        uint256 twin1 = _twinNow();
        _wash();
        assertEq(_par(), parBefore, "second wash lifted par");
        assertGe(_twinNow(), twin1, "second wash lowered the twin");
    }

    /// What a same-block wash CAN do (v10 reads the twin's inside growth live: the pool keeps no block-open copy of
    /// it): lift the twin toward its ceiling, the pool-wide growth at block open. That never lowers the hurdle, and
    /// it costs the washer far more than the carry it could save, even with the vault's own range elsewhere so the
    /// vault earns none of the wash fees.
    function test_washLiftOfTheTwinCostsMoreThanItSaves() public {
        vault = _newVault(1e18, 50, 30 days);
        _recenter(vault, 120);
        (int24 tlo, int24 thi,) = vault.position();
        (uint256 in0, uint256 in1) = manager.getFeeGrowthInside(key.toId(), tlo, thi);
        _chop(0, 60, 6);
        _moveTo(900); // the twin spends hours out of range: its credit is below the ceiling
        _chop(900, 60, 6);
        _moveTo(0);
        int24 c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c + 300, c + 900); // the vault leaves: wash fees in the twin range reach only the twin
        vm.warp(block.timestamp + 600);
        vm.roll(block.number + 1);
        (uint160 sp,,,) = manager.getSlot0(key.toId());
        uint256 twinBefore = _twinNow();
        {
            (, , uint256 shareBefore) = _credit(tlo, thi, in0, in1, 0, 0);
            emit log_named_uint("share before", shareBefore);
        }
        (uint256 b0, uint256 b1) = _bal();
        _washIn(2e18);
        (uint160 sp2,,,) = manager.getSlot0(key.toId());
        assertEq(sp2, sp, "wash did not return to the start price");
        uint256 lift = _twinNow() - twinBefore;
        uint256 cost = _lost(b0, b1, sp);
        uint256 saved = lift * vault.carryBps() / 10_000; // the most a lifted twin can take off the curator's carry
        emit log_named_uint("twin lift", lift);
        emit log_named_uint("wash cost", cost);
        emit log_named_uint("carry saved (upper bound)", saved);
        assertGt(lift, 0, "scenario: the wash lifted the twin");
        assertLt(saved * 2, cost, "a wash saves more carry than it costs");
    }
}
