// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// v8: concentration-neutral carry (research/concentration-neutral-carry.md). Carry is paid only on the excess over
/// max(par, lazy twin), where the lazy twin is the narrowest range the vault held this epoch, held untouched with
/// pool-wide fee growth. A range held static can never beat it, so leverage alone earns nothing; the depositor
/// floor (par, paid from the bond) is unchanged.
contract ConcentrationCarryTest is VaultFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant KEEPER = address(0x4EE9);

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

    /// max(par, lazy twin) at the block-open fee growth (what settle reads), and the twin alone.
    function _hurdleAndTwin() internal view returns (uint256 hurdle, uint256 twin) {
        (uint64 ts, uint160 s0, uint256 f0, uint256 f1, uint256 n) = vault.start();
        (uint256 g0, uint256 g1) = hook.referenceFeeGrowth(key.toId());
        uint160 s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        uint256 par;
        unchecked {
            twin = vault.lazyTwin(n, s0, s1, g0 - f0, g1 - f1);
            par = vault.benchmark(n, s0, s1, g0 - f0, g1 - f1, block.timestamp - ts);
        }
        hurdle = twin > par ? twin : par;
    }

    function _chop(int24 centre, int24 amp, uint256 n) internal {
        for (uint256 i; i < n; ++i) _moveTo(i % 2 == 0 ? centre + amp : centre - amp);
        _moveTo(centre);
    }

    // ---------------------------------------------------------------------
    // 1. leverage alone earns nothing
    // ---------------------------------------------------------------------

    /// A narrow range held static in a calm, in-range, choppy market: it beats par by a wide margin (that is the
    /// concentration), the depositors end above par, and the curator earns no carry for it.
    function test_staticNarrowRangeEarnsNoCarry() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        _chop(0, 60, 40);
        vm.warp(block.timestamp + 600);
        (uint256 hurdle, uint256 twin) = _hurdleAndTwin();
        (uint256 nav, uint256 bench, uint256 carry, uint256 paid) = _settled(vault);
        assertEq(paid, 0);
        assertGt(nav, bench + bench / 100, "the range really beat par by more than 1% (that is the leverage)");
        assertGe(nav, bench, "depositors are at or above par");
        assertGe(twin, bench, "the lazy twin sits at or above par");
        assertLe(carry, 1e3, "carry paid for leverage alone");
        // v7 would have paid carryBps of the whole excess over par.
        assertGt((nav - bench) * 2000 / 10_000, 1e15, "scenario: v7 would have paid real carry");
        // The static vault IS its own twin, to a few wei.
        assertApproxEqAbs(nav, hurdle, 1e3, "static vault differs from its lazy twin");
        assertEq(vault.balanceOf(CURATOR), 0);
    }

    /// Fuzz: a range held static (any width, any choppy in-range path) earns no carry beyond rounding, and the
    /// depositors are never below par.
    function testFuzz_staticRangeNeverEarnsCarry(uint8 widthSteps, uint8 amp, uint8 swings) public {
        int24 half = int24(uint24(bound(widthSteps, 1, 20))) * 60;
        int24 a = int24(uint24(bound(amp, 1, 120)));
        uint256 n = bound(swings, 2, 24);
        vault = _newVault(1e18);
        _recenter(vault, half);
        _chop(0, a < half ? a : half - 60, n);
        vm.warp(block.timestamp + 600);
        (uint256 nav, uint256 bench, uint256 carry, uint256 paid) = _settled(vault);
        assertLe(carry, 1e4, "static range earned carry");
        assertTrue(nav + paid >= bench, "depositors below par");
    }

    /// Narrowing right after a settle (the timing game: be wide at the snapshot, narrow for the epoch) is not
    /// rewarded: the lazy twin follows the narrowest range back to the epoch start.
    function test_narrowingAfterSettleEarnsNoCarry() public {
        vault = _newVault(1e18);
        _recenter(vault, 1200); // wide at the snapshot
        _chop(0, 60, 4);
        vm.warp(block.timestamp + 600);
        vault.settle(); // epoch 2 starts with a wide range
        uint256 c0 = vault.balanceOf(CURATOR);
        _recenter(vault, 120); // narrow right after the snapshot
        _chop(0, 60, 40);
        vm.warp(block.timestamp + 600);
        (uint256 nav, uint256 bench, uint256 carry,) = _settled(vault);
        assertGt(nav, bench + bench / 200, "narrowing really beat par");
        assertEq(carry, 0, "narrowing earned carry");
        assertEq(vault.balanceOf(CURATOR), c0);
    }

    // ---------------------------------------------------------------------
    // 2. management that beats the lazy twin earns carry
    // ---------------------------------------------------------------------

    /// A curator who positions a skewed range ahead of a +3% move beats par AND the lazy twin (the +-120 range
    /// ends out of range, all token1): carry is paid on the excess over the twin, not over par.
    function test_skilledRebalancingEarnsCarry() public {
        vault = _newVault(1e18);
        _skilledEpoch(vault);
        (uint256 hurdle, uint256 twin) = _hurdleAndTwin();
        (uint256 nav, uint256 bench, uint256 carry, uint256 paid) = _settled(vault);
        assertEq(paid, 0);
        assertGt(twin, 0);
        assertGt(nav, hurdle, "curator did not beat its lazy twin");
        assertGt(nav, bench);
        assertGt(carry, 0, "no carry for a curator who beat par and its twin");
        assertApproxEqAbs(carry, (nav - hurdle) * 2000 / 10_000, 1, "carry is carryBps of the excess over the hurdle");
        assertGt(vault.balanceOf(CURATOR) + vault.balanceOf(address(this)), 0);
    }

    /// Above par but below the lazy twin: no carry, and nothing is owed to depositors either.
    function test_aboveParBelowTwinPaysNothing() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        _chop(0, 60, 40); // twin = this range, held static
        int24 c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c - 600, c + 600); // management that gave up leverage: wider than the twin, fewer fees
        _chop(0, 60, 40);
        vm.warp(block.timestamp + 600);
        (uint256 hurdle,) = _hurdleAndTwin();
        (uint256 nav, uint256 bench, uint256 carry, uint256 paid) = _settled(vault);
        assertGt(nav, bench, "scenario: above par");
        assertLt(nav, hurdle, "scenario: below the twin");
        assertEq(carry, 0);
        assertEq(paid, 0);
    }

    // ---------------------------------------------------------------------
    // 3. the depositor floor is unchanged
    // ---------------------------------------------------------------------

    /// A narrow vault caught out of range misses par: the bond pays the shortfall exactly as in v7, whatever the twin
    /// says, and depositors end at par.
    function test_shortfallVsParStillPaidFromBond() public {
        vault = _newVault(1e18);
        uint256 bond0 = vault.bond();
        _recenter(vault, 120);
        _moveTo(400); // out of range: all token0 sold at the bottom of the move, behind par
        (uint256 hurdle,) = _hurdleAndTwin();
        (uint256 nav, uint256 bench, uint256 carry, uint256 paid) = _settled(vault);
        assertLt(nav, bench, "scenario: behind par");
        assertGt(paid, 0, "bond did not pay");
        assertEq(carry, 0);
        assertGe(hurdle, bench);
        assertEq(bond0 - vault.bond(), paid, "bond paid exactly the shortfall");
        // depositors (Alice) are made whole to par, up to dust
        uint256 aliceValue = vault.balanceOf(ALICE) * vault.nav() / vault.totalSupply();
        assertApproxEqRel(aliceValue, bench, 1e12, "depositors not at par");
        assertEq(vault.deficit(), paid);
    }

    // ---------------------------------------------------------------------
    // 4. manipulation: the hurdle reads only block-open fee growth and the TWAP
    // ---------------------------------------------------------------------

    /// A same-block wash cannot move par, the lazy twin, or therefore the hurdle (both read the block-open fee growth).
    function test_sameBlockWashCannotMoveHurdle() public {
        vault = _newVault(1e18);
        _skilledEpoch(vault);
        vm.roll(block.number + 1);
        (uint256 hurdleBefore, uint256 twinBefore) = _hurdleAndTwin();
        _wash(); // the block's first swap writes the snapshot; the wash happens after it
        (uint256 g0Live,) = manager.getFeeGrowthGlobals(key.toId());
        (uint256 g0Ref,) = hook.referenceFeeGrowth(key.toId());
        assertGt(g0Live, g0Ref, "wash did not raise live fee growth");
        (uint256 hurdleAfter, uint256 twinAfter) = _hurdleAndTwin();
        assertEq(twinAfter, twinBefore, "wash lifted the twin");
        assertEq(hurdleAfter, hurdleBefore, "wash lifted the hurdle");
        _wash();
        (uint256 hurdleAfter2, uint256 twinAfter2) = _hurdleAndTwin();
        assertEq(twinAfter2, twinBefore, "second wash lifted the twin");
        assertEq(hurdleAfter2, hurdleBefore, "second wash lifted the hurdle");
    }

    /// A wash right before settle cannot lower the carry (it can only add real fees to NAV, paid by the washer),
    /// and carry stays carryBps of the excess over the hurdle computed at block-open fee growth.
    function test_washBeforeSettleDoesNotLowerCarry() public {
        vault = _newVault(1e18);
        _skilledEpoch(vault);
        uint256 snap = vm.snapshotState();
        (, , uint256 carryClean,) = _settled(vault);
        vm.revertToState(snap);
        _wash();
        (uint256 hurdle,) = _hurdleAndTwin();
        (uint256 nav,, uint256 carryWash,) = _settled(vault);
        assertGe(carryWash, carryClean, "wash lowered the carry");
        assertApproxEqAbs(carryWash, (nav - hurdle) * 2000 / 10_000, 1, "carry not against the block-open hurdle");
    }

    /// Donations (which would lift fee growth, hence the twin) are blocked by the hook.
    function test_donationCannotRaiseTheTwin() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        vm.expectRevert();
        donateRouter.donate(key, 1e18, 1e18, ZERO_BYTES);
    }

    // ---------------------------------------------------------------------
    // 5. the twin itself
    // ---------------------------------------------------------------------

    /// No range yet (idle first epoch): the hurdle is just par.
    function test_noRangeNoTwin() public {
        vault = _newVault(1e18);
        (, uint256 twin) = _hurdleAndTwin();
        assertEq(twin, 0);
    }

    /// Closed form: at no price move and no fees the twin is the epoch's starting NAV.
    function test_twinIsStartNavWithoutMoveOrFees() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        (, uint160 s0,,, uint256 n) = vault.start();
        assertApproxEqRel(vault.lazyTwin(n, s0, s0, 0, 0), n, 1e12);
    }
}
