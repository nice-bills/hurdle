// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {Vm} from "forge-std/Test.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {ParHistory} from "../src/ParHistory.sol";
import {VaultFixture} from "./VaultFixture.sol";

contract ParHistoryTest is VaultFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    ParHistory par;
    PoolId id;

    function setUp2() internal {
        par = new ParHistory(600, 8);
        id = key.toId();
    }

    modifier withPar() {
        setUp2();
        _;
    }

    function _wash(PoolKey memory k, int256 amt) internal {
        swapRouter.swap(k, IPoolManager.SwapParams(true, -amt, TickMath.MIN_SQRT_PRICE + 1), PoolSwapTest.TestSettings(false, false), ZERO_BYTES);
        swapRouter.swap(k, IPoolManager.SwapParams(false, -amt * 2, TickMath.MAX_SQRT_PRICE - 1), PoolSwapTest.TestSettings(false, false), ZERO_BYTES);
    }

    // ---- correctness against the vault's own par ----

    /// One vault epoch: par from ParHistory over the same window equals bench / navStart - 1 (to 1 bp).
    function test_matchesVaultParOverAnEpoch() public withPar {
        vault = _newVault(1e18);
        par.poke(key); // same block as the vault's first deposit: same TWAP, same block-open fee growth
        (, , , , uint256 nav0) = vault.start();
        uint256 t0 = block.timestamp;
        _moveTo(900);
        _moveTo(-400);
        _moveTo(250);
        vm.warp(block.timestamp + 700);
        par.poke(key);
        uint256 t1 = block.timestamp;
        vm.recordLogs();
        vault.settle();
        uint256 bench;
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IHurdleVault.Settled.selector) {
                (, bench,,,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
            }
        }
        assertGt(bench, 0, "scenario: settled");
        int256 vaultBps = int256((bench * 10_000) / nav0) - 10_000;
        int256 exact = par.parReturnExact(id, t0, t1);
        assertApproxEqAbs(exact, vaultBps, 1, "exact par != vault par");
        assertNotEq(exact, 0, "scenario: par moved");
        // The chained index over the same single window is identical.
        assertEq(par.parReturn(id, t0, t1), exact, "index ratio != exact for one segment");
    }

    /// With fee income in the window (washing generates fees), ParHistory still equals vault.benchmark for the same inputs.
    function test_matchesVaultBenchmarkWithFees() public withPar {
        vault = _newVault(1e18);
        par.poke(key);
        uint256 t0 = block.timestamp;
        for (uint256 i; i < 4; ++i) {
            vm.warp(block.timestamp + 700);
            vm.roll(block.number + 1);
            _wash(key, 50e18);
        }
        vm.warp(block.timestamp + 700);
        vm.roll(block.number + 1);
        par.poke(key);
        ParHistory.Checkpoint memory a = par.checkpointAt(id, 0);
        ParHistory.Checkpoint memory b = par.checkpointAt(id, 1);
        assertGt(b.feeGrowth0X128 + b.feeGrowth1X128, a.feeGrowth0X128 + a.feeGrowth1X128, "scenario: fees accrued");
        uint256 v = vault.benchmark(
            1e18,
            TickMath.getSqrtPriceAtTick(a.tick),
            TickMath.getSqrtPriceAtTick(b.tick),
            b.feeGrowth0X128 - a.feeGrowth0X128,
            b.feeGrowth1X128 - a.feeGrowth1X128,
            b.timestamp - t0
        );
        assertEq(par.parReturnExact(id, t0, block.timestamp), int256((v * 10_000) / 1e18) - 10_000);
        assertEq(par.feeCapBps(id), vault.maxFeeAprBps(), "fee cap differs from vault");
    }

    // ---- manipulation ----

    /// A same-block wash before the poke cannot change the checkpoint: the hook's block-open fee growth is what is stored.
    function test_sameBlockWashIsNoOp() public withPar {
        par.poke(key);
        vm.warp(block.timestamp + 700);
        vm.roll(block.number + 1);
        uint256 snap = vm.snapshotState();
        par.poke(key);
        ParHistory.Checkpoint memory clean = par.checkpointAt(id, 1);
        vm.revertToState(snap);

        _wash(key, 500e18);
        (uint256 l0, uint256 l1) = manager.getFeeGrowthGlobals(id);
        par.poke(key);
        ParHistory.Checkpoint memory washed = par.checkpointAt(id, 1);
        assertEq(washed.feeGrowth0X128, clean.feeGrowth0X128, "wash moved fg0");
        assertEq(washed.feeGrowth1X128, clean.feeGrowth1X128, "wash moved fg1");
        assertEq(washed.index, clean.index, "wash moved par index");
        assertTrue(l0 > clean.feeGrowth0X128 || l1 > clean.feeGrowth1X128, "scenario: live fee growth did move");
    }

    // ---- rate limit, batching, several pools ----

    function test_rateLimitAndPokeMany() public withPar {
        par.poke(key);
        vm.expectRevert(ParHistory.TooSoon.selector);
        par.poke(key);
        vm.warp(block.timestamp + 599);
        vm.expectRevert(ParHistory.TooSoon.selector);
        par.poke(key);

        // A second pool on the same hook (different fee tier): one contract serves both.
        (PoolKey memory k2,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(hook)), 500, SQRT_PRICE_1_1);
        vm.warp(block.timestamp + 1200);
        PoolKey[] memory ks = new PoolKey[](2);
        ks[0] = key;
        ks[1] = k2;
        assertEq(par.pokeMany(ks), 2);
        assertEq(par.pokeMany(ks), 0, "second batch in the same block: nothing due");
        assertEq(par.length(id), 2);
        assertEq(par.length(k2.toId()), 1);
        assertEq(par.feeCapBps(k2.toId()), 500 * 16);
        assertEq(par.feeCapBps(id), 3000 * 16);
        // A pool whose hook is not ready (new, under 10 min of history) is skipped, not fatal.
        (PoolKey memory k3,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(hook)), 100, SQRT_PRICE_1_1);
        vm.warp(block.timestamp + 700);
        ks = new PoolKey[](2);
        ks[0] = k3;
        ks[1] = key;
        assertEq(par.pokeMany(ks), 2); // 700s > MIN_TWAP_WINDOW: k3 is ready too
    }

    function test_pokeRevertsWhileHookHasNoHistory() public withPar {
        (PoolKey memory k3,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(hook)), 100, SQRT_PRICE_1_1);
        vm.expectRevert(); // InsufficientHistory, bubbled
        par.poke(k3);
        PoolKey[] memory ks = new PoolKey[](1);
        ks[0] = k3;
        assertEq(par.pokeMany(ks), 0);
    }

    function test_pokeRejectsHooklessPool() public withPar {
        (PoolKey memory plain,) = initPool(currency0, currency1, IHooks(address(0)), 3000, SQRT_PRICE_1_1);
        vm.expectRevert(ParHistory.NoHook.selector);
        par.poke(plain);
    }

    // ---- gaps and interpolation ----

    function test_gapInterpolationAndEdges() public withPar {
        par.poke(key);
        uint256 t0 = block.timestamp;
        _moveTo(600); // price moves, 1800s pass
        vm.warp(block.timestamp + 3 days);
        par.poke(key);
        uint256 t1 = block.timestamp;
        uint256 i0 = par.parIndexAt(id, t0);
        uint256 i1 = par.parIndexAt(id, t1);
        assertEq(i0, 1e18);
        assertGt(i1, i0, "price up: par up");
        // midpoint of the gap is the average of the two indices (linear)
        uint256 mid = par.parIndexAt(id, t0 + (t1 - t0) / 2);
        assertApproxEqAbs(mid, (i0 + i1) / 2, 1);
        // inside the gap just before t1 it is still below the closing value
        assertLt(par.parIndexAt(id, t1 - 1), i1);
        // after the newest checkpoint: held flat, never extrapolated; staleness tells you how old
        vm.warp(block.timestamp + 1 days);
        assertEq(par.parIndexAt(id, block.timestamp), i1);
        assertEq(par.staleness(id), 1 days);
        // before the first checkpoint: revert
        vm.expectRevert(ParHistory.NoCheckpoint.selector);
        par.parIndexAt(id, t0 - 1);
        // reversed window
        vm.expectRevert(ParHistory.BadWindow.selector);
        par.parReturn(id, t1, t0);
        // empty pool
        vm.expectRevert(ParHistory.NoCheckpoint.selector);
        par.parIndexAt(PoolId.wrap(bytes32(uint256(1))), t1);
        assertEq(par.staleness(PoolId.wrap(bytes32(uint256(1)))), type(uint256).max);
    }

    /// Windows compose: (1 + r(a,c)) = (1 + r(a,b))(1 + r(b,c)), within rounding; and exact stays close to chained.
    function test_windowsCompose() public withPar {
        uint256[4] memory ts;
        par.poke(key);
        ts[0] = block.timestamp;
        for (uint256 i = 1; i < 4; ++i) {
            _moveTo(int24(int256(i) * 150));
            vm.warp(block.timestamp + 600);
            par.poke(key);
            ts[i] = block.timestamp;
        }
        int256 ab = par.parReturn(id, ts[0], ts[2]);
        int256 bc = par.parReturn(id, ts[2], ts[3]);
        int256 ac = par.parReturn(id, ts[0], ts[3]);
        int256 composed = ((10_000 + ab) * (10_000 + bc)) / 10_000 - 10_000;
        assertApproxEqAbs(composed, ac, 2);
        assertApproxEqAbs(par.parReturnExact(id, ts[0], ts[3]), ac, 3, "chained vs direct drift");
    }

    // ---- ring wraparound ----

    function test_ringWraparound() public withPar {
        uint256[] memory times = new uint256[](20);
        uint256[] memory idx = new uint256[](20);
        for (uint256 n; n < 20; ++n) {
            if (n > 0) _moveTo(int24(int256(n % 5) * 40 - 80));
            vm.warp(block.timestamp + 600);
            par.poke(key);
            times[n] = block.timestamp;
            idx[n] = par.latest(id).index;
        }
        assertEq(par.count(id), 20);
        assertEq(par.length(id), 8, "ring keeps CAPACITY");
        for (uint256 i; i < 8; ++i) {
            ParHistory.Checkpoint memory c = par.checkpointAt(id, i);
            assertEq(c.timestamp, times[12 + i], "oldest-first order after wrap");
            assertEq(c.index, idx[12 + i]);
        }
        // reads inside the retained range still work and match the originals
        assertEq(par.parIndexAt(id, times[15]), idx[15]);
        assertEq(par.parIndexAt(id, times[19]), idx[19]);
        // evicted history is not readable (never a silently wrong answer)
        vm.expectRevert(ParHistory.NoCheckpoint.selector);
        par.parIndexAt(id, times[11]);
        vm.expectRevert(ParHistory.NoCheckpoint.selector);
        par.checkpointAt(id, 8);
        // the chain across the wrap is unbroken: ratio of two retained indices = product of the segment returns
        int256 r = par.parReturn(id, times[12], times[19]);
        assertEq(r, int256((idx[19] * 10_000) / idx[12]) - 10_000);
    }

    function test_constructorBounds() public {
        vm.expectRevert("PARAMS");
        new ParHistory(0, 8);
        vm.expectRevert("PARAMS");
        new ParHistory(600, 1);
    }
}
