// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {HurdleVaultV10} from "../../src/v10/HurdleVaultV10.sol";
import {ReplayHarnessV10} from "./ReplayV10.t.sol";

/// Evidence for research/winning-curator.md: does a skilled curator earn real carry under v10 while depositors stay
/// at or above par? Same real weeks and the same harness as ReplayV10 (Patient and Chaser are the baseline rows).
/// Four more curators trade the same pool, each in its own vault:
///   SKILL-A  vol-band re-centre: width = 3 x trailing hourly vol; re-centre only when the 30-min TWAP leaves the
///            inner half of the range.
///   SKILL-B  regime width: at each settle, width = 2.5 x the last 3 hours' vol (widen when it is rough, narrow
///            when it is calm), centred on spot; no mid-hour moves.
///   SKILL-C  SKILL-A with the range leaned a quarter-width toward the last 2 hours' move when it is large.
///   ORACLE   knows the next hour's high and low and sets the tightest range covering them (perfect foresight:
///            the skill CEILING, not a strategy anyone can run).
/// The three SKILL rules read only past and current prices (spot, the hook's TWAP, past hourly closes); no row after
/// the current one is read. Only the ORACLE reads ahead.
/// Run one week (default `forge test` skips it, like the other replays):
///   REPLAY_CSV=data/weeks/2026-10-31.csv forge test --match-contract WinningCuratorV10 -vv
/// Every week: script/winning-curator.sh
contract WinningCuratorV10 is ReplayHarnessV10 {
    uint8 constant K_A = 0;
    uint8 constant K_B = 1;
    uint8 constant K_C = 2;
    uint8 constant K_D = 3;
    uint8 constant K_E = 4;
    uint8 constant K_ORACLE = 5;

    struct Cur {
        HurdleVaultV10 v;
        address who;
        Track tr;
        uint8 kind;
        string name;
        uint256 bond0;
        uint256 reb; // successful rebalances after the initial range
        uint256 refused;
        uint256 topUps;
        uint256 topUpAmt;
        uint256 lastTry;
        uint256 minRatio; // lowest depositor / par over all settlements, 1e18
        uint256 lastRatio; // depositor / par at the last settlement, 1e18
        bool pending;
        bool widened; // SKILL-D: already widened this epoch
        int24 anchor; // SKILL-D: spot tick at the epoch start
        int24 pLo;
        int24 pHi;
    }

    Cur[] cs;
    uint256 pMin = type(uint256).max; // Patient / Chaser: lowest and last depositor / par at a settlement
    uint256 cMin = type(uint256).max;
    uint256 pLast;
    uint256 cLast;
    uint256[] T; // row timestamps
    uint160[] S; // row sqrt prices
    int24[] K; // row ticks
    int256[] dh; // hourly changes of the spot tick, one per settlement (past only)

    // ---------------------------------------------------------------------

    function test_winningCurator() public {
        string memory csv = vm.envOr("REPLAY_CSV", string(""));
        if (bytes(csv).length == 0) vm.skip(true); // opt-in: shows as skipped, not as a silent pass

        _load(csv);
        _setUp(T[0], S[0]);
        t0_ = T[0];
        minDepositorVsPar = type(uint256).max;
        topUp = true;
        _newCurators(S[0]);
        uint256 patientBond0 = patient.bondValue();
        uint256 chaserBond0 = chaser.bondValue();
        uint256 chaserRebalances;

        uint256 nextSettle = T[0] + EPOCH;
        for (uint256 i = 1; i < T.length; ++i) {
            if (T[i] > block.timestamp) vm.warp(T[i]);
            if (T[i] >= nextSettle) {
                _settleBoth();
                pLast = FullMath.mulDiv(_depositorRatio(patient, tp), 1e18, tp.par);
                cLast = FullMath.mulDiv(_depositorRatio(chaser, tc), 1e18, tc.par);
                if (pLast < pMin) pMin = pLast;
                if (cLast < cMin) cMin = cLast;
                for (uint256 c; c < cs.length; ++c) _settleCur(cs[c]);
                _afterSettle(i);
                nextSettle = T[i] + EPOCH;
            }
            _swapTo(S[i]);
            (int24 lo0,,) = chaser.position();
            _maybeChase();
            (int24 lo1,,) = chaser.position();
            if (lo0 != lo1) ++chaserRebalances;
            for (uint256 c; c < cs.length; ++c) _act(cs[c], i);
        }

        // ---- report -----------------------------------------------------
        string memory week = _weekName(csv);
        _report(week, "Patient (+-10%)", patient, tp, patientBond0, 0, 0, 0, pMin, pLast);
        _report(week, "Chaser (+-2%)", chaser, tc, chaserBond0, chaserRebalances, chaseTopUps, chaseTopUpAmount, cMin, cLast);
        for (uint256 c; c < cs.length; ++c) {
            Cur storage cu = cs[c];
            _report(week, cu.name, cu.v, cu.tr, cu.bond0, cu.reb, cu.topUps, cu.topUpAmt, cu.minRatio, cu.lastRatio);
        }

        // ---- assertions -------------------------------------------------
        assertGt(settlements, 0, "no settlement happened");
        // Depositors are at or above par at every settlement (within 1 bp of rounding), for every curator. (Par is
        // settled hourly; between settlements NAV can wander, which is why the guarantee is checked at settlements.)
        for (uint256 c; c < cs.length; ++c) {
            assertGe(cs[c].minRatio, 0.9999e18, string.concat(cs[c].name, ": depositors below par at a settlement"));
        }
        assertGe(pMin, 0.9999e18, "patient depositors below par at a settlement");
        assertGe(cMin, 0.9999e18, "chaser depositors below par at a settlement");

        // The perfect-foresight curator earns real carry every week it is not fired.
        Cur storage o = cs[K_ORACLE];
        assertFalse(o.v.fired(), "oracle fired");
        assertGt(o.tr.take, 0, "oracle earned no carry");
        _pin(week);
    }

    // ---------------------------------------------------------------------
    // Setup
    // ---------------------------------------------------------------------

    function _load(string memory csv) internal {
        vm.readLine(csv); // header
        while (true) {
            string memory line = vm.readLine(csv);
            if (bytes(line).length == 0) break;
            (uint256 t, uint160 s) = _row(line);
            T.push(t);
            S.push(s);
            K.push(TickMath.getTickAtSqrtPrice(s));
        }
        vm.closeFile(csv);
    }

    function _newCurators(uint160 s0) internal {
        uint256 a0 = 1e12;
        uint256 a1 = FullMath.mulDiv(FullMath.mulDiv(a0, s0, Q96), s0, Q96);
        string[6] memory names = [
            "SKILL-A vol-band re-centre",
            "SKILL-B regime width",
            "SKILL-C momentum lean",
            "SKILL-D spike widen",
            "SKILL-E wide re-centre",
            "ORACLE (foresight)"
        ];
        for (uint8 k; k < 6; ++k) {
            address who = address(uint160(0xD1 + k));
            Cur storage c = cs.push();
            c.who = who;
            c.kind = k;
            c.name = names[k];
            c.v = _vault(who, a0, a1, a1 / 10);
            c.tr = _track(c.v);
            c.bond0 = c.v.bondValue();
            c.minRatio = type(uint256).max;
            int24 ctr = _floor(_tick());
            (int24 lo, int24 hi) = k == K_ORACLE ? _oracleRange(1) : (ctr - 150, ctr + 150);
            vm.prank(who);
            c.v.rebalance(lo, hi);
        }
    }

    // ---------------------------------------------------------------------
    // Settlement bookkeeping
    // ---------------------------------------------------------------------

    function _settleCur(Cur storage c) internal {
        _settle(c.v, c.tr);
        _checkVsPar(c.v, c.tr);
        uint256 r = FullMath.mulDiv(_depositorRatio(c.v, c.tr), 1e18, c.tr.par);
        if (r < c.minRatio) c.minRatio = r;
        c.lastRatio = r;
        if (c.v.fired()) try c.v.rebalance(0, 0) {} catch {} // keeper parks a fired vault
    }

    /// Runs once per settlement, after every vault has settled, before the row's swap. Past data only, except the
    /// ORACLE which reads the next hour.
    function _afterSettle(uint256 i) internal {
        dh.push(int256(_tick()) - (dh.length == 0 ? int256(K[0]) : _lastClose));
        _lastClose = int256(_tick());
        uint256 s3 = _sigma(3);
        for (uint256 c; c < cs.length; ++c) {
            Cur storage cu = cs[c];
            if (cu.v.fired()) continue;
            if (cu.kind == K_D) {
                // narrow (2 x vol) at the start of every hour; widens mid-hour only if the price runs (see _act)
                int24 ctr = _floor(_tick());
                int24 half = _clampHalf(_sigma(24) * 2);
                cu.widened = false;
                cu.anchor = _tick();
                _queue(cu, ctr - half, ctr + half);
            } else if (cu.kind == K_B) {
                int24 ctr = _floor(_tick());
                int24 half = _clampHalf(s3 * 25 / 10);
                _queue(cu, ctr - half, ctr + half);
            } else if (cu.kind == K_ORACLE) {
                (int24 lo, int24 hi) = _oracleRange(i);
                _queue(cu, lo, hi);
            }
        }
    }

    int256 _lastClose;

    function _queue(Cur storage c, int24 lo, int24 hi) internal {
        c.pending = true;
        c.pLo = lo;
        c.pHi = hi;
        c.lastTry = 0;
    }

    // ---------------------------------------------------------------------
    // The curators
    // ---------------------------------------------------------------------

    function _act(Cur storage c, uint256 i) internal {
        if (c.v.fired() || block.timestamp < c.lastTry + 600 && !c.pending) return;
        if (c.pending) {
            if (block.timestamp < c.lastTry + 60) return;
            c.lastTry = block.timestamp;
            if (_tryRebalance(c, c.pLo, c.pHi)) c.pending = false;
            return;
        }
        if (c.kind == K_D) {
            // Widen once per hour, when the spot has run more than 1.5 x hourly vol from the hour's open.
            if (c.widened) return;
            int24 mv = _tick() > c.anchor ? _tick() - c.anchor : c.anchor - _tick();
            if (uint256(uint24(mv)) * 2 <= _sigma(24) * 3) return;
            c.lastTry = block.timestamp;
            int24 wh = _clampHalf(_sigma(24) * 6);
            int24 wc = _floor(_tick());
            if (_tryRebalance(c, wc - wh, wc + wh)) c.widened = true;
            return;
        }
        if (c.kind != K_A && c.kind != K_C && c.kind != K_E) return;
        // Re-centre only when the 30-min TWAP leaves the inner half of the current range.
        (int24 lo, int24 hi,) = c.v.position();
        int24 tw = hook.twapTick(key.toId());
        int24 centre = (lo + hi) / 2;
        int24 half = (hi - lo) / 2;
        int24 dev = tw > centre ? tw - centre : centre - tw;
        if (dev * 2 <= half) return;
        c.lastTry = block.timestamp;
        int24 newHalf = _clampHalf(_sigma(24) * (c.kind == K_E ? 8 : 3));
        int24 ctr = _floor(_tick());
        if (c.kind == K_C) {
            int256 m = dh.length >= 2 ? dh[dh.length - 1] + dh[dh.length - 2] : int256(0);
            int256 sig = int256(_sigma(24));
            if (m > sig) ctr += newHalf / 4;
            else if (m < -sig) ctr -= newHalf / 4;
            ctr = _floor(ctr);
        }
        i; // the row index is not read: decisions use only state at or before it
        _tryRebalance(c, ctr - newHalf, ctr + newHalf);
    }

    function _tryRebalance(Cur storage c, int24 lo, int24 hi) internal returns (bool ok) {
        vm.prank(c.who);
        try c.v.rebalance(lo, hi) {
            ++c.reb;
            return true;
        } catch (bytes memory err) {
            if (bytes4(err) == HurdleVaultV10.BondBelowFloor.selector) {
                uint256 target = c.v.nav() * c.v.minBondBps() * 3 / 2 / 10_000;
                uint256 have = c.v.bond();
                if (target > have) {
                    uint256 amt = target - have;
                    MockERC20(Currency.unwrap(currency1)).transfer(c.who, amt);
                    vm.startPrank(c.who);
                    c.v.postBond(amt);
                    try c.v.rebalance(lo, hi) {
                        ok = true;
                        ++c.reb;
                    } catch {}
                    vm.stopPrank();
                    ++c.topUps;
                    c.topUpAmt += amt;
                    if (ok) return true;
                }
            }
            ++c.refused;
            return false;
        }
    }

    /// Past data only: root-mean-square of the last `n` hourly changes of the spot tick, in ticks (50 until 4 exist).
    function _sigma(uint256 n) internal view returns (uint256) {
        uint256 m = dh.length;
        if (m < 4) return 50;
        if (n > m) n = m;
        uint256 sum;
        for (uint256 k = m - n; k < m; ++k) {
            uint256 d = dh[k] < 0 ? uint256(-dh[k]) : uint256(dh[k]);
            sum += d * d;
        }
        return _isqrt(sum / n);
    }

    function _isqrt(uint256 x) internal pure returns (uint256 r) {
        if (x == 0) return 0;
        r = x;
        uint256 y = (r + 1) / 2;
        while (y < r) {
            r = y;
            y = (x / y + y) / 2;
        }
    }

    /// Half-width in ticks, rounded to the tick spacing, between +-60 (0.6%) and +-600 (6%).
    function _clampHalf(uint256 raw) internal pure returns (int24) {
        uint256 h = (raw + 5) / 10 * 10;
        if (h < 60) h = 60;
        if (h > 600) h = 600;
        return int24(uint24(h));
    }

    /// ORACLE: the tightest range covering every spot tick from row `i` to the end of the epoch that starts there.
    /// Reads rows AFTER `i` (foresight), which is the whole point of this curator.
    function _oracleRange(uint256 i) internal view returns (int24 lo, int24 hi) {
        uint256 end = (i == 1 ? T[0] : T[i]) + EPOCH; // row 1 is the first epoch's start
        uint256 j = i;
        while (j < T.length && T[j] < end) ++j;
        int24 mn = K[i];
        int24 mx = K[i];
        for (uint256 r = i; r < j; ++r) {
            if (K[r] < mn) mn = K[r];
            if (K[r] > mx) mx = K[r];
        }
        lo = _floor(mn);
        hi = _floor(mx) + SPACING; // the upper tick is exclusive
        if (hi - lo < 2 * SPACING) hi = lo + 2 * SPACING;
    }

    // ---------------------------------------------------------------------
    // Reporting
    // ---------------------------------------------------------------------

    function _weekName(string memory csv) internal pure returns (string memory) {
        bytes memory b = bytes(csv);
        // "data/weeks/2026-10-31.csv" -> "2026-10-31"
        uint256 end = b.length - 4;
        bytes memory out = new bytes(10);
        for (uint256 k; k < 10; ++k) out[k] = b[end - 10 + k];
        return string(out);
    }

    function _ppm(uint256 x, uint256 cap) internal pure returns (uint256) {
        return FullMath.mulDiv(x, 1e6, cap); // 1e-6 of starting NAV
    }

    function _sppm(int256 x, uint256 cap) internal pure returns (int256) {
        return x * 1e6 / int256(cap);
    }

    struct M {
        uint256 carry;
        uint256 paid;
        int256 bondChange;
        int256 net;
        uint256 atRisk;
    }

    function _metrics(HurdleVaultV10 v, Track storage tr, uint256 bond0, uint256 topUpAmt) internal view returns (M memory m) {
        m.carry = tr.take;
        m.paid = tr.paid;
        m.bondChange = int256(v.bondValue()) - int256(bond0) - int256(topUpAmt);
        m.net = int256(m.carry) + m.bondChange;
        m.atRisk = bond0 + topUpAmt;
    }

    /// One parseable line: ROW|week|name|carry_ppmNAV|carry_ppmBond|paid_ppmNAV|bondChange_ppmNAV|net_ppmNAV|
    /// net_ppmBond|depLast_ppmOverPar|depMin_ppmOverPar|rebalances|topUps|fired
    function _report(
        string memory week,
        string memory name,
        HurdleVaultV10 v,
        Track storage tr,
        uint256 bond0,
        uint256 reb,
        uint256 topUps,
        uint256 topUpAmt,
        uint256 minRatio,
        uint256 lastRatio
    ) internal {
        M memory m = _metrics(v, tr, bond0, topUpAmt);
        uint256 cap = tr.initialCapital;
        int256 depFinal = int256(lastRatio) - 1e18; // at the last settlement
        int256 depMin = int256(minRatio) - 1e18;
        string memory row = string.concat("ROW|", week, "|", name, "|", vm.toString(_ppm(m.carry, cap)));
        row = string.concat(row, "|", vm.toString(_ppm(m.carry, m.atRisk)), "|", vm.toString(_ppm(m.paid, cap)));
        row = string.concat(row, "|", vm.toString(_sppm(m.bondChange, cap)), "|", vm.toString(_sppm(m.net, cap)));
        row = string.concat(row, "|", vm.toString(_sppm(m.net, m.atRisk)), "|", vm.toString(depFinal / 1e12));
        row = string.concat(row, "|", vm.toString(depMin / 1e12), "|", vm.toString(reb), "|", vm.toString(topUps));
        row = string.concat(row, "|", v.fired() ? "fired" : "ok");
        emit log_string(row);
    }

    /// Pins every curator's carry (1e-6 of starting NAV) to the numbers in research/winning-curator.md, so the table
    /// cannot drift from the code. The replay is deterministic. Order: A, B, C, D, E, ORACLE.
    function _pin(string memory week) internal view {
        uint256[6] memory exp = _expected(keccak256(bytes(week)));
        if (exp[0] == type(uint256).max) return; // a week not in the table
        for (uint256 c; c < 6; ++c) {
            assertEq(_ppm(cs[c].tr.take, cs[c].tr.initialCapital), exp[c], string.concat(cs[c].name, ": carry drifted from research/winning-curator.md"));
        }
    }

    /// Carry in 1e-6 of starting NAV, order A, B, C, D, E, ORACLE: the numbers in research/winning-curator.md.
    function _expected(bytes32 w) internal pure returns (uint256[6] memory e) {
        if (w == keccak256("2026-10-10")) return [uint256(68), 155, 145, 154, 145, 17711];
        if (w == keccak256("2026-10-17")) return [uint256(398), 269, 278, 341, 14, 19832];
        if (w == keccak256("2026-10-24")) return [uint256(285), 1372, 342, 6154, 9467, 29183];
        if (w == keccak256("2026-10-31")) return [uint256(195), 1828, 567, 851, 151, 14719];
        if (w == keccak256("2026-11-07")) return [uint256(262), 281, 314, 93, 63, 20126];
        e[0] = type(uint256).max; // a week not in the table
    }
}
