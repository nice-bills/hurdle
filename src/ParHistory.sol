// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";

/// What ParHistory reads from a Hurdle-style oracle hook (HurdleHook or any HurdleOracle subclass).
interface IParSource {
    function twapTick(PoolId id) external view returns (int24);
    function referenceFeeGrowth(PoolId id) external view returns (uint256, uint256);
}

/// Same optional interface the vault uses to calibrate its fee cap on a dynamic-fee pool.
interface IParFeeCap {
    function hurdleCapFee() external view returns (uint24);
}

/// @title ParHistory: par (the passive full-range LP benchmark) as a public, composable oracle.
/// @notice Anyone can `poke` a Hurdle pool. Each poke checkpoints (timestamp, TWAP tick, block-open fee growth, par index)
/// into a per-pool ring buffer. Anyone, any contract, can then read par's return over any window. Par here is exactly
/// the HurdleVault benchmark: a full-range position worth V at tick t0 is worth V*(s1/s0) + capped fees at tick t1,
/// priced at the hook's TWAP and its block-open fee growth, so a same-block wash swap cannot move a checkpoint.
/// @dev One contract serves every pool: state is keyed by PoolId (the key binds the hook, so a fake hook only
/// pollutes its own pool id). No admin, no upgrade, no fees. Rate limited per pool by `MIN_INTERVAL`.
/// Two return reads: `parReturn` is the chained index ratio (smooth, interpolated, composes across windows);
/// `parReturnExact` re-prices the window directly between two checkpoints and equals the vault's own par
/// for the same start and end (a vault epoch is one such window).
contract ParHistory {
    using PoolIdLibrary for PoolKey;

    uint256 public constant WAD = 1e18;
    uint256 private constant Q96 = 1 << 96;
    uint256 private constant Q128 = 1 << 128;
    uint256 private constant MAX_FEE_APR_CEILING_BPS = 100_000;

    /// Minimum seconds between two checkpoints of one pool.
    uint32 public immutable MIN_INTERVAL;
    /// Checkpoints kept per pool; the oldest is overwritten after that.
    uint32 public immutable CAPACITY;

    struct Checkpoint {
        uint32 timestamp;
        int24 tick; // hook TWAP tick
        uint128 index; // par index, WAD, 1e18 at the pool's first checkpoint
        uint256 feeGrowth0X128; // block-open feeGrowthGlobal0
        uint256 feeGrowth1X128;
    }

    struct Pool {
        address hook;
        uint64 count; // checkpoints ever written
        uint32 maxFeeAprBps; // fee credit cap, as the vault computes it
    }

    mapping(PoolId => Pool) public pools;

    /// @notice The fee-credit cap (bps of NAV per year) this pool's par uses; same value a HurdleVault on the pool would use.
    function feeCapBps(PoolId id) external view returns (uint32) {
        return pools[id].maxFeeAprBps;
    }

    /// @notice Total checkpoints ever written for the pool.
    function count(PoolId id) external view returns (uint64) {
        return pools[id].count;
    }
    mapping(PoolId => mapping(uint256 => Checkpoint)) private _cp; // slot = n % CAPACITY

    event Poked(PoolId indexed id, uint64 indexed n, uint32 timestamp, int24 tick, uint256 index);

    error TooSoon();
    error NoHook();
    error DynamicFeeNotDeclared();
    error NoCheckpoint(); // the window starts before the oldest retained checkpoint (or none exists)
    error BadWindow();

    constructor(uint32 minInterval, uint32 capacity) {
        require(minInterval > 0 && capacity >= 2, "PARAMS");
        MIN_INTERVAL = minInterval;
        CAPACITY = capacity;
    }

    // ---------------------------------------------------------------------
    // Writes
    // ---------------------------------------------------------------------

    /// @notice Checkpoint one pool. Permissionless; reverts TooSoon within MIN_INTERVAL of the last checkpoint
    /// and bubbles the hook's revert (InsufficientHistory) while the pool is too young for a TWAP.
    function poke(PoolKey calldata key) external returns (uint64 n) {
        n = _poke(key);
    }

    /// @notice Checkpoint several pools in one transaction. Pools that are not due (or whose hook reverts) are skipped.
    /// @return poked how many checkpoints were written
    function pokeMany(PoolKey[] calldata keys) external returns (uint256 poked) {
        for (uint256 i; i < keys.length; ++i) {
            if (!due(keys[i])) continue;
            try this.poke(keys[i]) {
                ++poked;
            } catch {}
        }
    }

    function _poke(PoolKey calldata key) private returns (uint64 n) {
        PoolId id = key.toId();
        Pool storage p = pools[id];
        n = p.count;
        Checkpoint memory last;
        if (n == 0) {
            if (address(key.hooks) == address(0)) revert NoHook();
            p.hook = address(key.hooks);
            p.maxFeeAprBps = _capFor(key);
        } else {
            last = _cp[id][(n - 1) % CAPACITY];
            if (block.timestamp < uint256(last.timestamp) + MIN_INTERVAL) revert TooSoon();
        }
        int24 tick = IParSource(p.hook).twapTick(id);
        (uint256 fg0, uint256 fg1) = IParSource(p.hook).referenceFeeGrowth(id);
        uint256 index = WAD;
        if (n != 0) {
            Checkpoint memory cur = Checkpoint(uint32(block.timestamp), tick, 0, fg0, fg1);
            index = FullMath.mulDiv(last.index, _window(last, cur, p.maxFeeAprBps), WAD);
        }
        require(index <= type(uint128).max, "INDEX");
        // forge-lint: disable-next-line(unsafe-typecast)
        _cp[id][n % CAPACITY] = Checkpoint(uint32(block.timestamp), tick, uint128(index), fg0, fg1);
        p.count = n + 1;
        emit Poked(id, n, uint32(block.timestamp), tick, index);
    }

    function _capFor(PoolKey calldata key) private view returns (uint32) {
        uint256 capFee = key.fee;
        if (LPFeeLibrary.isDynamicFee(key.fee)) {
            try IParFeeCap(address(key.hooks)).hurdleCapFee() returns (uint24 f) {
                capFee = f;
            } catch {}
            if (capFee == 0 || capFee >= LPFeeLibrary.OVERRIDE_FEE_FLAG) revert DynamicFeeNotDeclared();
        }
        // forge-lint: disable-next-line(unsafe-typecast)
        return uint32(capFee >= 6_250 ? MAX_FEE_APR_CEILING_BPS : capFee * 16);
    }

    // ---------------------------------------------------------------------
    // Reads
    // ---------------------------------------------------------------------

    /// @notice True when `poke(key)` would write now (ignoring the hook's own TWAP readiness).
    function due(PoolKey calldata key) public view returns (bool) {
        Pool storage p = pools[key.toId()];
        if (p.count == 0) return true;
        return block.timestamp >= uint256(_cp[key.toId()][(p.count - 1) % CAPACITY].timestamp) + MIN_INTERVAL;
    }

    /// @notice Number of checkpoints currently readable (at most CAPACITY).
    function length(PoolId id) public view returns (uint256) {
        uint64 c = pools[id].count;
        return c > CAPACITY ? CAPACITY : c;
    }

    /// @notice The i-th retained checkpoint, 0 = oldest.
    function checkpointAt(PoolId id, uint256 i) public view returns (Checkpoint memory) {
        uint256 len = length(id);
        if (i >= len) revert NoCheckpoint();
        return _cp[id][(pools[id].count - len + i) % CAPACITY];
    }

    function latest(PoolId id) external view returns (Checkpoint memory) {
        uint256 len = length(id);
        if (len == 0) revert NoCheckpoint();
        return checkpointAt(id, len - 1);
    }

    /// @notice Seconds since the newest checkpoint (type(uint256).max if none). Consumers should bound this.
    function staleness(PoolId id) external view returns (uint256) {
        uint256 len = length(id);
        if (len == 0) return type(uint256).max;
        return block.timestamp - checkpointAt(id, len - 1).timestamp;
    }

    /// @notice Par index at time `t` (WAD; 1e18 = the pool's first checkpoint). Linear between the two
    /// surrounding checkpoints; after the newest checkpoint it is held flat at the newest value (nearest, never
    /// extrapolated); before the oldest retained checkpoint it reverts NoCheckpoint.
    function parIndexAt(PoolId id, uint256 t) public view returns (uint256) {
        (uint256 i, bool exact) = _floor(id, t);
        Checkpoint memory a = checkpointAt(id, i);
        if (exact || i + 1 == length(id)) return a.index;
        Checkpoint memory b = checkpointAt(id, i + 1);
        uint256 dt = b.timestamp - a.timestamp;
        uint256 el = t - a.timestamp;
        if (b.index >= a.index) return a.index + FullMath.mulDiv(b.index - a.index, el, dt);
        return a.index - FullMath.mulDiv(a.index - b.index, el, dt);
    }

    /// @notice Par's return over [from, to] in basis points (signed): index(to) / index(from) - 1, both interpolated.
    /// Windows compose: (1 + r(a,c)) = (1 + r(a,b)) * (1 + r(b,c)).
    function parReturn(PoolId id, uint256 from, uint256 to) external view returns (int256) {
        if (to < from) revert BadWindow();
        uint256 a = parIndexAt(id, from);
        uint256 b = parIndexAt(id, to);
        return int256(FullMath.mulDiv(b, 10_000, a)) - 10_000;
    }

    /// @notice Par's return in bps priced directly (the vault's formula) between the checkpoints at or before
    /// `from` and `to`. For checkpoint timestamps this equals what a HurdleVault epoch with that start and end books as par.
    function parReturnExact(PoolId id, uint256 from, uint256 to) external view returns (int256) {
        if (to < from) revert BadWindow();
        (uint256 i,) = _floor(id, from);
        (uint256 j,) = _floor(id, to);
        Checkpoint memory a = checkpointAt(id, i);
        Checkpoint memory b = checkpointAt(id, j);
        if (b.timestamp == a.timestamp) return 0;
        return int256(FullMath.mulDiv(_window(a, b, pools[id].maxFeeAprBps), 10_000, WAD)) - 10_000;
    }

    function _window(Checkpoint memory a, Checkpoint memory b, uint256 cap) private pure returns (uint256) {
        unchecked {
            return _benchmark(
                WAD,
                TickMath.getSqrtPriceAtTick(a.tick),
                TickMath.getSqrtPriceAtTick(b.tick),
                b.feeGrowth0X128 - a.feeGrowth0X128,
                b.feeGrowth1X128 - a.feeGrowth1X128,
                b.timestamp - a.timestamp,
                cap
            );
        }
    }

    /// Greatest logical index with timestamp <= t. Reverts NoCheckpoint if none (empty, or t before the oldest).
    function _floor(PoolId id, uint256 t) private view returns (uint256 i, bool exact) {
        uint256 len = length(id);
        if (len == 0 || t < checkpointAt(id, 0).timestamp) revert NoCheckpoint();
        uint256 lo = 0;
        uint256 hi = len - 1;
        while (lo < hi) {
            uint256 mid = (lo + hi + 1) / 2;
            if (checkpointAt(id, mid).timestamp <= t) lo = mid;
            else hi = mid - 1;
        }
        return (lo, checkpointAt(id, lo).timestamp == t);
    }

    /// Identical to HurdleVault.benchmark with nav0 = WAD.
    function _benchmark(
        uint256 nav0,
        uint160 s0,
        uint160 s1,
        uint256 dfg0X128,
        uint256 dfg1X128,
        uint256 elapsed,
        uint256 maxFeeAprBps
    ) internal pure returns (uint256) {
        uint256 l = FullMath.mulDiv(nav0, Q96, 2 * uint256(s0));
        uint256 principal = FullMath.mulDiv(l, 2 * uint256(s1), Q96);
        uint256 f0 = FullMath.mulDiv(l, dfg0X128, Q128);
        uint256 f1 = FullMath.mulDiv(l, dfg1X128, Q128);
        uint256 fees = FullMath.mulDiv(FullMath.mulDiv(f0, s1, Q96), s1, Q96) + f1;
        uint256 maxFees = FullMath.mulDiv(nav0, maxFeeAprBps * elapsed, 10_000 * 365 days);
        return principal + (fees < maxFees ? fees : maxFees);
    }
}
