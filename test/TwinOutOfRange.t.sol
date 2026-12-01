// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// Pins what the lazy twin does once price leaves its range (research/lazy-twin-out-of-range.md). The twin is credited
/// with the pool-wide fee growth, as if it were always in range. A real static copy earns only while in range, so the
/// credit is an UPPER BOUND: exact for an epoch spent in range, too high after an excursion. These tests state both
/// halves: the overstatement is at least the fee growth earned while out of range and at most all fee growth (so it is measurable and bounded), and
/// it only ever errs toward a higher hurdle (less carry), never a lower one.
contract TwinOutOfRangeTest is VaultFixture {
    function _swing(int24 centre, int24 amp, uint256 n) internal {
        for (uint256 i; i < n; ++i) _moveTo(i % 2 == 0 ? centre + amp : centre - amp);
        _moveTo(centre);
    }

    function _growth() internal view returns (uint256 g0, uint256 g1) {
        return hook.referenceFeeGrowth(key.toId());
    }

    /// Epoch: 10 swings inside the range, then 20 swings entirely above it, then back to the start price.
    /// The static vault earns fees only in the first phase; the twin as built is credited with both.
    struct G {
        uint256 f0;
        uint256 f1;
        uint256 a0;
        uint256 a1;
        uint256 b0;
        uint256 b1;
        uint256 n0;
        uint160 s0;
        uint160 s1;
    }

    function _twin(G memory g, uint256 d0, uint256 d1) internal view returns (uint256) {
        return vault.lazyTwin(g.n0, g.s0, g.s1, d0, d1);
    }

    function test_excursionOverstatesTwinByAtLeastTheOutOfRangeFees() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        G memory g;
        (, g.s0, g.f0, g.f1, g.n0) = vault.start();

        _swing(0, 60, 10);
        _moveTo(600);
        (g.a0, g.a1) = _growth(); // from here to the next snapshot the price never touches the vault's range
        _swing(600, 60, 20);
        (g.b0, g.b1) = _growth();
        _moveTo(0);
        (uint256 c0, uint256 c1) = _growth();
        g.s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        assertGt(g.b0 - g.a0 + g.b1 - g.a1, 0, "scenario: the pool charged fees while the vault was out of range");

        uint256 asBuilt = _twin(g, c0 - g.f0, c1 - g.f1);
        uint256 outCredit = _twin(g, g.b0 - g.a0, g.b1 - g.a1) - _twin(g, 0, 0); // twin credit for the pure out-of-range fees

        // The static vault IS its own exact twin (it earns only while in range): settle and compare.
        (uint256 nav,, uint256 carry, uint256 paid) = _settled(vault);
        uint256 exact = nav + paid;
        // 1. The twin as built is too high by at least the credit for fees earned while the range was untouched, and by
        // no more than the credit for all fee growth (the crossings into and out of range do earn in range).
        assertGe(asBuilt + 4, exact + outCredit, "overstatement is smaller than the out-of-range credit");
        assertLe(asBuilt, exact + _twin(g, c0 - g.f0, c1 - g.f1) - _twin(g, 0, 0), "overstatement exceeds the whole fee credit");
        assertGt(outCredit, 0, "scenario: the out-of-range credit is real money");
        assertLt(nav, asBuilt, "vault is below the twin as built");

        // 3. Conservative direction: a static vault never beats the twin as built, so it earns no carry.
        assertEq(carry, 0, "static vault earned carry");
    }

    /// Same epoch with no excursion: the twin as built is exact (credit = fees actually earned in range).
    function test_inRangeEpochTwinIsExact() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        (, uint160 s0, uint256 f0, uint256 f1, uint256 n0) = vault.start();
        _swing(0, 60, 30);
        (uint256 g0, uint256 g1) = _growth();
        uint160 s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        uint256 twin = vault.lazyTwin(n0, s0, s1, g0 - f0, g1 - f1);
        (uint256 nav,, uint256 carry,) = _settled(vault);
        assertApproxEqRel(nav, twin, 1e12, "in range all epoch: twin as built must equal the vault");
        assertEq(carry, 0);
    }
}
