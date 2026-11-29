// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// Tests that exist to prove README claims one by one (see research/judge-review-v6.md).
contract ProofClaimsTest is VaultFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    // ---------------------------------------------------------------------
    // helpers
    // ---------------------------------------------------------------------

    /// Sell `amt` token0, then buy back to the starting price, in the current block.
    function _wash(PoolKey memory k, uint256 amt) internal {
        (uint160 s0,,,) = manager.getSlot0(k.toId());
        swapRouter.swap(
            k, IPoolManager.SwapParams(true, -int256(amt), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
        swapRouter.swap(
            k, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
    }

    /// Swap (exact in the direction needed) until the pool price equals `sqrtTarget`.
    function _pushToSqrt(uint160 sqrtTarget) internal {
        (uint160 now_,,,) = manager.getSlot0(key.toId());
        if (now_ == sqrtTarget) return;
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(sqrtTarget < now_, -int256(1e30), sqrtTarget),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
    }

    // ---------------------------------------------------------------------
    // 1. Why a hooked, fresh pool: without the hook, same-block wash moves par
    // ---------------------------------------------------------------------

    /// Par is `benchmark(start.nav, s0, s1, dfg0, dfg1, elapsed)`. With the hook the fee growth it is fed is
    /// `referenceFeeGrowth` (the block-open snapshot), which same-block wash cannot move. On a pool without
    /// the hook the only source is the live `getFeeGrowthGlobals`, which same-block wash moves, so par is
    /// washable (by up to the cap) within a single block.
    function test_hooklessPoolParIsWashable() public {
        vault = _newVault(1e18);
        PoolKey memory plain;
        (plain,) = initPool(currency0, currency1, IHooks(address(0)), 3000, SQRT_PRICE_1_1);
        modifyLiquidityRouter.modifyLiquidity(plain, LIQUIDITY_PARAMS, ZERO_BYTES);

        vm.warp(block.timestamp + 60);
        vm.roll(block.number + 1);
        // Block-open fee growth on both pools.
        (uint256 h0, uint256 h1) = hook.referenceFeeGrowth(key.toId());
        (uint256 p0, uint256 p1) = manager.getFeeGrowthGlobals(plain.toId());

        // Same-block wash on both pools.
        _wash(plain, 100e18);
        _wash(key, 100e18);

        // Hooked pool: the reference is the block-open value, so par's input is unchanged...
        (uint256 r0, uint256 r1) = hook.referenceFeeGrowth(key.toId());
        assertEq(r0, h0, "hook: same-block wash moved the reference (token0)");
        assertEq(r1, h1, "hook: same-block wash moved the reference (token1)");
        // ...even though the live value did move.
        (uint256 l0, uint256 l1) = manager.getFeeGrowthGlobals(key.toId());
        assertTrue(l0 > h0 || l1 > h1, "scenario: the hooked pool's live fee growth moved");

        // Hookless pool: live fee growth is all there is, and the wash moved it.
        (uint256 q0, uint256 q1) = manager.getFeeGrowthGlobals(plain.toId());
        assertTrue(q0 > p0 || q1 > p1, "no hook: wash did not move fee growth");

        // Par for the same vault start and one hour: from the reference vs from the washed live value.
        uint256 parHooked = _par(r0 - h0, r1 - h1);
        uint256 parNoHook = _par(q0 - p0, q1 - p1);
        uint256 parIdle = _par(0, 0);
        assertEq(parHooked, parIdle, "hook: par moved");
        assertGt(parNoHook, parIdle, "no hook: par did not move");
    }

    /// par of the vault's start NAV at an unchanged price after one hour, given a fee-growth delta.
    function _par(uint256 d0, uint256 d1) internal view returns (uint256) {
        (, uint160 s0,,, uint256 nav0) = vault.start();
        return vault.benchmark(nav0, s0, s0, d0, d1, 3600);
    }

    // ---------------------------------------------------------------------
    // 2. Dynamic-fee pools: the hook never sets a fee, so they charge 0
    // ---------------------------------------------------------------------

    /// A pool initialised with the dynamic-fee flag on HurdleHook has LP fee 0 forever (the hook never calls
    /// updateDynamicLPFee), so swaps grow no fee growth: par earns no fee credit and wash has nothing to inflate.
    function test_dynamicFeePool_chargesNoFee() public {
        (PoolKey memory dk,) = initPool(currency0, currency1, IHooks(address(hook)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SQRT_PRICE_1_1);
        modifyLiquidityRouter.modifyLiquidity(dk, LIQUIDITY_PARAMS, ZERO_BYTES);
        (,,, uint24 lpFee) = manager.getSlot0(dk.toId());
        assertEq(lpFee, 0, "dynamic pool starts at fee 0");

        vm.warp(block.timestamp + 60);
        vm.roll(block.number + 1);
        _wash(dk, 100e18);
        _wash(dk, 100e18);
        (,,, lpFee) = manager.getSlot0(dk.toId());
        assertEq(lpFee, 0, "hook set a dynamic fee");
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(dk.toId());
        assertEq(g0, 0, "fee growth token0");
        assertEq(g1, 0, "fee growth token1");

        // The vault's cap on such a pool is the 1000% ceiling, but there is nothing for it to clip.
        HurdleVault v = new HurdleVault(manager, dk, CURATOR, 2000, 200, 50, 600);
        assertEq(v.maxFeeAprBps(), 100_000, "ceiling");
        uint160 s = TickMath.getSqrtPriceAtTick(0);
        assertEq(v.benchmark(10e18, s, s, g0, g1, 3600), 10e18, "par on a dynamic-fee pool is principal only");
    }

    // ---------------------------------------------------------------------
    // 3a. Fail-safe: withdrawals work when settling or the price read reverts
    // ---------------------------------------------------------------------

    function _breakOracleReads() internal {
        vm.mockCallRevert(address(hook), abi.encodeWithSelector(HurdleHook.twapTick.selector), "");
        vm.mockCallRevert(address(hook), abi.encodeWithSelector(HurdleHook.referenceTick.selector), "");
        vm.mockCallRevert(address(hook), abi.encodeWithSelector(HurdleHook.referenceFeeGrowth.selector), "");
    }

    /// With every hook read the vault uses reverting: `settle` reverts, but `withdraw` still pays out the
    /// holder's whole pro-rata share (in kind, no price needed), the pool still trades, and liquidity can
    /// be added and removed directly.
    function test_poolAndWithdrawalsSurviveBrokenOracleReads() public {
        vault = _newVault(1e18);
        _recenter(vault, 600);
        vm.warp(block.timestamp + 700); // epoch over: withdraw will try to settle
        _breakOracleReads();

        vm.expectRevert();
        vault.settle();

        // The pool is unaffected: swap and direct liquidity changes work.
        swap(key, true, -1e15, ZERO_BYTES);
        swap(key, false, -1e15, ZERO_BYTES);
        IPoolManager.ModifyLiquidityParams memory p =
            IPoolManager.ModifyLiquidityParams(-600, 600, 1e18, bytes32(uint256(7)));
        modifyLiquidityRouter.modifyLiquidity(key, p, ZERO_BYTES);
        p.liquidityDelta = -1e18;
        modifyLiquidityRouter.modifyLiquidity(key, p, ZERO_BYTES);

        // The depositor leaves with everything (and so does the curator's whole stake).
        uint256 aliceShares = vault.balanceOf(ALICE);
        assertGt(aliceShares, 0);
        MockERC20 t0 = MockERC20(Currency.unwrap(currency0));
        MockERC20 t1 = MockERC20(Currency.unwrap(currency1));
        uint256 b0 = t0.balanceOf(ALICE);
        uint256 b1 = t1.balanceOf(ALICE);
        vm.prank(ALICE);
        vault.withdraw(aliceShares);
        vm.clearMockedCalls();
        assertEq(vault.balanceOf(ALICE), 0);
        // ~10e18 of each token went in; about that much (less 1000 dead shares' slice and rounding) comes out.
        assertGt(t0.balanceOf(ALICE) - b0 + t1.balanceOf(ALICE) - b1, 19e18, "withdrawal paid out too little");
    }

    /// The hook's beforeSwap never reverts, whatever the swap size, time gap and direction.
    function testFuzz_beforeSwapNeverReverts(uint32 gap, uint96 amt, bool dir) public {
        gap = uint32(bound(gap, 0, 30 days));
        amt = uint96(bound(amt, 1e6, 1e21));
        vm.warp(block.timestamp + gap);
        swap(key, dir, -int256(uint256(amt)), ZERO_BYTES);
        swap(key, !dir, -int256(uint256(amt)), ZERO_BYTES);
    }

    // ---------------------------------------------------------------------
    // 3b. Four sandwiched rebalances cost the curator less than the bond
    // ---------------------------------------------------------------------

    /// README: "a single block's sandwich costs at most ~50 bp" (maxTickDeviation 50 ticks) and the constructor
    /// ties MAX_REBALANCES_PER_EPOCH (4) x maxTickDeviation to the bond floor. Here an attacker pushes spot 40
    /// ticks against the curator before each of 4 rebalances (alternating direction, so each one trades the
    /// whole vault) and pushes it back after. Each sandwich costs under 50 bp of NAV, the four together under
    /// 4 x 50 bp and under the bond, and a fifth rebalance reverts.
    function test_fourSandwichedRebalancesLoseLessThanBond() public {
        vault = _newVault(1e18);
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        int24 c = _floorTick();
        uint256 nav0 = vault.navAt(s0);
        uint256 bond0 = vault.bondValue();
        assertGt(bond0, nav0 * 200 / 10_000, "bond above the floor");

        uint256 prev = nav0;
        for (uint256 i; i < 4; ++i) {
            vm.warp(block.timestamp + 13);
            vm.roll(block.number + 1);
            bool above = i % 2 == 0; // range above spot needs token0: the vault buys it, so the attacker pumps first
            _pushToSqrt(TickMath.getSqrtPriceAtTick(above ? c + 40 : c - 40));
            vm.prank(CURATOR);
            if (above) vault.rebalance(c + 60, c + 600);
            else vault.rebalance(c - 600, c - 60);
            _pushToSqrt(s0);
            uint256 navNow = vault.navAt(s0);
            uint256 lost = prev > navNow ? prev - navNow : 0;
            emit log_named_uint("sandwich loss, bp of NAV x100", lost * 1_000_000 / nav0);
            assertLt(lost * 10_000, nav0 * 50, "one sandwich cost 50 bp or more");
            prev = navNow;
        }
        uint256 total = nav0 > prev ? nav0 - prev : 0;
        assertLe(total * 10_000, nav0 * 4 * 50, "four sandwiches cost more than 4 x 50 bp");
        assertLt(total, bond0, "four sandwiches cost more than the bond");
        assertGt(total, 0, "scenario: the sandwich should cost something");

        vm.prank(CURATOR);
        vm.expectRevert(HurdleVault.TooManyRebalances.selector);
        vault.rebalance(c - 600, c + 600);
    }

    // ---------------------------------------------------------------------
    // 3c. previewDeposit never quotes under what deposit pulls
    // ---------------------------------------------------------------------

    /// `previewDeposit` ignores the position's uncollected fees (its NatSpec says so), so the real pull can
    /// exceed the quote by that drift. Pinned: never more than 1 bp over, so a 1 bp slack on max0/max1 is enough.
    function testFuzz_previewDepositWithinFeeDrift(uint256 shareFrac, int24 move) public {
        move = int24(bound(move, -40, 40));
        vault = _newVault(1e18);
        _recenter(vault, 600);
        if (move != 0) _moveTo(move);
        vm.roll(block.number + 1);
        vm.warp(vault.epochStart() + vault.epochSeconds()); // epoch over: deposit settles then joins
        vault.settle();
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 10); // inside the new deposit window
        shareFrac = bound(shareFrac, 1e15, 1e18);
        uint256 shares = vault.totalSupply() * shareFrac / 1e19; // up to 10% of supply
        (uint256 q0, uint256 q1) = vault.previewDeposit(shares);
        address bob = address(0xB0B);
        _fund(bob, address(vault), q0 * 2 + 1e18, q1 * 2 + 1e18);
        MockERC20 t0 = MockERC20(Currency.unwrap(currency0));
        MockERC20 t1 = MockERC20(Currency.unwrap(currency1));
        uint256 b0 = t0.balanceOf(bob);
        uint256 b1 = t1.balanceOf(bob);
        vm.prank(bob);
        vault.deposit(shares, q0 * 2 + 1e18, q1 * 2 + 1e18);
        assertLe((b0 - t0.balanceOf(bob)) * 10_000, q0 * 10_001, "token0 pulled > quote + 1 bp");
        assertLe((b1 - t1.balanceOf(bob)) * 10_000, q1 * 10_001, "token1 pulled > quote + 1 bp");
    }
}
