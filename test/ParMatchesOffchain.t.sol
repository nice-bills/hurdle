// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ReplayHarness} from "./Replay.t.sol";

/// Pins the README claim "onchain par matches an exact offchain computation to within 0.001 bp at every
/// settlement" as a forge assertion, on the real mainnet swap weeks.
///
/// Method. The real swaps of a week (data/weeks/<week>.csv) are replayed through a v4 pool with the real
/// HurdleHook and two vaults (Patient static, Chaser re-centering), exactly as test/Replay.t.sol does. At every
/// hourly settlement the test computes par the way Replay does (compounding bench / startNav from the vault's
/// own Settled event) and compares it with a REFERENCE par read from a committed fixture.
///
/// The reference is independent of all Solidity here. data/par_reference.py derives it from the swap CSV alone,
/// in exact Decimal arithmetic: pool tick per swap, the hook's TWAP as the oracle's NatSpec describes it
/// (per-block accumulator, 60 s ring, 30-minute window, floor rounding), the price at that tick (no TickMath),
/// then par = compounded (2 s1 + fees) / (2 s0) with v4's swap-to-price fee rule and the 80% APR fee cap. The
/// fixture also lists the reference TWAP tick, and the test requires the hook's tick to be exactly equal, so a
/// bug in the oracle or in the tick-to-price step cannot hide behind an agreeing par.
///
/// Fixture provenance (reproduce / verify):
///   python3 -I data/par_reference.py generate   # rewrites data/par_reference/<week>.csv
///   python3 -I data/par_reference.py check      # fails if a committed fixture differs from a fresh regeneration
/// Two hash checks bind the pieces together: (1) each fixture's first line carries sha256 of the swap CSV it was
/// derived from, and the test refuses to run if the CSV it replays hashes differently; (2) the fixture's own
/// sha256 is pinned below, so it cannot be regenerated to fit a changed contract without editing this file.
///
/// Profiles. Default `forge test`: the first SLICE settlements (a day) of each week. `REPLAY=1 forge test
/// --match-contract ParMatchesOffchain` runs every settlement of every week (about 25 s per week).
contract ParMatchesOffchain is ReplayHarness {
    /// 0.001 bp of par (par starts at 1e18): 1e-7 relative.
    uint256 constant TOL_E18 = 1e11;
    uint256 constant SLICE = 24;

    // sha256 of the committed fixtures (see "Fixture provenance").
    bytes32 constant FIXTURE_RANGE = 0x8107bf78a42fd5a0ef06ddeb08054ad67e1ad8bb283ff1c6856411b5e9d30cb3;
    bytes32 constant FIXTURE_DOWN = 0xe254b40e0399b1c2010610de3eaf4a339943ce64af3fdc6d9f497ea1c6f74afa;

    struct RefRow {
        uint256 t;
        int24 tick;
        uint256 par;
    }

    uint256 internal maxDiffE18;
    uint256 internal maxTickErr;

    // ---- default profile: one day of each README week -------------------------------------------------------

    function test_parMatchesOffchain_rangeWeek_firstDay() public {
        _run("2026-10-31", FIXTURE_RANGE, SLICE);
    }

    function test_parMatchesOffchain_downWeek_firstDay() public {
        _run("2026-11-07", FIXTURE_DOWN, SLICE);
    }

    // ---- REPLAY=1: every settlement of every real week ------------------------------------------------------

    function test_parMatchesOffchain_rangeWeek_full() public {
        _requireReplayFlag();
        _run("2026-10-31", FIXTURE_RANGE, type(uint256).max);
    }

    function test_parMatchesOffchain_downWeek_full() public {
        _requireReplayFlag();
        _run("2026-11-07", FIXTURE_DOWN, type(uint256).max);
    }

    // ---- the pool-history fixture is sound ------------------------------------------------------------------

    /// The fixture is a faithful record of the generator's contract: its swap-CSV hash must match.
    function test_fixtureHashesMatchTheSwapData() public view {
        _checkHashes("2026-10-31", FIXTURE_RANGE);
        _checkHashes("2026-11-07", FIXTURE_DOWN);
    }

    function _requireReplayFlag() internal {
        if (!vm.envOr("REPLAY", false)) vm.skip(true); // opt-in: shows as skipped, not as a silent pass
    }

    // ---------------------------------------------------------------------------------------------------------

    function _run(string memory week, bytes32 fixtureHash, uint256 maxSettlements) internal {
        string memory csv = string.concat("data/weeks/", week, ".csv");
        RefRow[] memory ref = _checkHashes(week, fixtureHash);
        uint256 want = ref.length - 1; // settlements in the fixture (row 0 is t0, par = 1)

        vm.readLine(csv); // header
        (uint256 t0, uint160 s0) = _row(vm.readLine(csv));
        assertEq(ref[0].t, t0, "fixture t0 != replay t0");
        _setUp(t0, s0);
        t0_ = t0;
        minDepositorVsPar = type(uint256).max;
        topUp = true;
        assertEq(int256(hook.twapTick(key.toId())), int256(ref[0].tick), "t0: hook TWAP tick != reference");

        uint256 nextSettle = t0 + EPOCH;
        uint256 limit = maxSettlements < want ? maxSettlements : want;
        while (settlements < limit) {
            string memory line = vm.readLine(csv);
            if (bytes(line).length == 0) break;
            (uint256 t, uint160 s) = _row(line);
            if (t > block.timestamp) vm.warp(t);
            if (t >= nextSettle) {
                // Same instant, same state as Replay: settle both vaults before this row's swap.
                int24 hookTick = hook.twapTick(key.toId());
                _settleBoth();
                nextSettle = t + EPOCH;
                _compare(ref[settlements], settlements, hookTick, tp.par, tc.par);
                if (settlements == limit) break;
            }
            _swapTo(s);
            _maybeChase();
        }
        vm.closeFile(csv);

        assertEq(settlements, limit, "replay ended before the fixture did");
        if (maxSettlements >= want) assertEq(settlements, want, "full run must cover every fixture settlement");
        emit log_named_string("week", week);
        emit log_named_uint("settlements compared", settlements);
        emit log_named_uint("max |par_onchain - par_reference|, 1e-6 bp", maxDiffE18 / 1e8);
        emit log_named_uint("max |TWAP tick error| (ticks)", maxTickErr);
        emit log_named_uint("tolerance, 1e-6 bp (0.001 bp)", TOL_E18 / 1e8);
    }

    function _compare(RefRow memory r, uint256 k, int24 hookTick, uint256 parPatient, uint256 parChaser) internal {
        assertEq(block.timestamp, r.t, "settlement timestamp != reference");
        int256 te = int256(hookTick) - int256(r.tick);
        if (te < 0) te = -te;
        if (uint256(te) > maxTickErr) maxTickErr = uint256(te);
        assertEq(int256(hookTick), int256(r.tick), "hook TWAP tick != reference TWAP tick");
        uint256 dp = parPatient > r.par ? parPatient - r.par : r.par - parPatient;
        uint256 dc = parChaser > r.par ? parChaser - r.par : r.par - parChaser;
        uint256 d = dp > dc ? dp : dc;
        if (d > maxDiffE18) maxDiffE18 = d;
        if (d > TOL_E18) {
            emit log_named_uint("settlement index", k);
            emit log_named_uint("onchain par (patient)", parPatient);
            emit log_named_uint("onchain par (chaser)", parChaser);
            emit log_named_uint("reference par", r.par);
        }
        assertLe(dp, TOL_E18, "patient par differs from the offchain reference by more than 0.001 bp");
        assertLe(dc, TOL_E18, "chaser par differs from the offchain reference by more than 0.001 bp");
    }

    /// Hash checks (see header), then parse the fixture: `# sha256_swaps=<hex>`, a comment line, a column
    /// header, then `k,t,twapTick,twapSqrtPriceX96,par_e18` rows.
    function _checkHashes(string memory week, bytes32 fixtureHash) internal view returns (RefRow[] memory ref) {
        string memory text = vm.readFile(string.concat("data/par_reference/", week, ".csv"));
        assertEq(sha256(bytes(text)), fixtureHash, "fixture changed: regenerate deliberately and re-pin its sha256");
        string[] memory lines = vm.split(text, "\n");
        bytes32 swapsHash = sha256(bytes(vm.readFile(string.concat("data/weeks/", week, ".csv"))));
        assertEq(
            lines[0],
            string.concat("# sha256_swaps=", _hex(swapsHash)),
            "fixture was generated from different swap data"
        );
        uint256 n;
        for (uint256 i = 3; i < lines.length; ++i) if (bytes(lines[i]).length != 0) ++n;
        ref = new RefRow[](n);
        for (uint256 i; i < n; ++i) {
            string[] memory f = vm.split(lines[i + 3], ",");
            assertEq(vm.parseUint(f[0]), i, "fixture rows out of order");
            ref[i] = RefRow(vm.parseUint(f[1]), int24(vm.parseInt(f[2])), vm.parseUint(f[4]));
        }
    }

    function _hex(bytes32 h) internal pure returns (string memory) {
        bytes memory a = "0123456789abcdef";
        bytes memory s = new bytes(64);
        for (uint256 i; i < 32; ++i) {
            s[2 * i] = a[uint8(h[i]) >> 4];
            s[2 * i + 1] = a[uint8(h[i]) & 0x0f];
        }
        return string(s);
    }
}
