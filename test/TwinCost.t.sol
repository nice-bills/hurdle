// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Test.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {ReplayHarness} from "./Replay.t.sol";

/// Diagnostic for research/lazy-twin-out-of-range.md. Replays a real week (same harness as Replay.t.sol) and writes
/// one row per vault per settlement with everything the lazy-twin hurdle read: the epoch's start, the twin range, the
/// hurdle as built (twin credited with the pool-wide fee growth) and what the vault was actually paid. data/twin_cost.py
/// then recomputes the twin with fees credited only while price is inside the twin range (exact, from the swap CSV) and
/// reports what the upper bound cost the curators in carry.
/// Run: TWIN_CSV=data/weeks/2026-10-31.csv TWIN_OUT=demo/out/twin-range-week.csv forge test --match-contract TwinCost -vv
contract TwinCost is ReplayHarness {
    function test_twinCost() public {
        string memory csv = vm.envOr("TWIN_CSV", string(""));
        if (bytes(csv).length == 0) vm.skip(true); // opt-in, like Replay
        string memory out = vm.envOr("TWIN_OUT", string("demo/out/twin.csv"));
        vm.writeFile(out, "vault,tStart,t,s0,s1,nav0,nav,bench,twinAsBuilt,twinLo,twinHi,take,paid,deficitBefore,supply,excluded,fired\n");

        vm.readLine(csv);
        (uint256 t0, uint160 s0) = _row(vm.readLine(csv));
        _setUp(t0, s0);
        t0_ = t0;
        minDepositorVsPar = type(uint256).max;
        topUp = true;

        uint256 nextSettle = t0 + EPOCH;
        while (true) {
            string memory line = vm.readLine(csv);
            if (bytes(line).length == 0) break;
            (uint256 t, uint160 s) = _row(line);
            if (t > block.timestamp) vm.warp(t);
            if (t >= nextSettle) {
                _logSettle(patient, "p", out);
                _logSettle(chaser, "c", out);
                settlements++;
                if (patient.fired()) try patient.rebalance(0, 0) {} catch {}
                if (chaser.fired()) try chaser.rebalance(0, 0) {} catch {}
                nextSettle = t + EPOCH;
            }
            _swapTo(s);
            _maybeChase();
        }
        vm.closeFile(csv);
        assertGt(settlements, 0);
    }

    struct Row {
        uint64 ts;
        uint160 s0;
        uint160 s1;
        uint256 n0;
        uint256 twin;
        int24 lo;
        int24 hi;
        uint256 deficitBefore;
        uint256 supply;
        uint256 excluded;
        uint256 nav;
        uint256 bench;
        uint256 take;
        uint256 paid;
    }

    function _logSettle(HurdleVault v, string memory tag, string memory out) internal {
        Row memory r;
        uint256 f0;
        uint256 f1;
        (r.ts, r.s0, f0, f1, r.n0) = v.start();
        r.s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        {
            (uint256 g0, uint256 g1) = hook.referenceFeeGrowth(key.toId());
            unchecked {
                r.twin = v.lazyTwin(r.n0, r.s0, r.s1, g0 - f0, g1 - f1);
            }
        }
        uint256 w = uint256(vm.load(address(v), bytes32(uint256(17)))); // _twinLo (3 bytes), _twinHi (3 bytes)
        r.lo = int24(uint24(w));
        r.hi = int24(uint24(w >> 24));
        r.deficitBefore = v.deficit();
        r.supply = v.totalSupply();
        r.excluded = v.bondShares() + v.balanceOf(v.curator());

        vm.recordLogs();
        v.settle();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter != address(v) || logs[i].topics[0] != IHurdleVault.Settled.selector) continue;
            (r.nav, r.bench, r.take, r.paid,,) =
                abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
        }
        vm.writeLine(out, _csv(tag, r, v.fired()));
    }

    function _csv(string memory tag, Row memory r, bool fired_) internal view returns (string memory row) {
        row = string.concat(tag, ",", vm.toString(uint256(r.ts)), ",", vm.toString(block.timestamp));
        row = string.concat(row, ",", vm.toString(uint256(r.s0)), ",", vm.toString(uint256(r.s1)));
        row = string.concat(row, ",", vm.toString(r.n0), ",", vm.toString(r.nav), ",", vm.toString(r.bench));
        row = string.concat(row, ",", vm.toString(r.twin), ",", vm.toString(int256(r.lo)), ",", vm.toString(int256(r.hi)));
        row = string.concat(row, ",", vm.toString(r.take), ",", vm.toString(r.paid), ",", vm.toString(r.deficitBefore));
        row = string.concat(row, ",", vm.toString(r.supply), ",", vm.toString(r.excluded));
        row = string.concat(row, ",", fired_ ? "1" : "0");
    }
}
