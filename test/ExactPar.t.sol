// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HookMiner} from "./utils/HookMiner.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {ReplayHarnessV9} from "./v9/ReplayV9.t.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {HurdleVaultV9} from "../src/v9/HurdleVaultV9.sol";

/// v9: par is EXACT. The v8 vault credited at most 80% APR of fees to par; here there is no cap, and onchain par must
/// match an offchain computation with no cap to within 0.001 bp at every settlement, on the real mainnet swap weeks,
/// including the 2026-10-24 week (138% vol) where the v8 cap clipped par in 6 of 166 settlements (the first at k = 140,
/// where the v8 reference differs from this one: par 0.95169 there vs 0.95180 exact). The default run replays the last
/// 31 hours of that week (all six clipped hours); REPLAY=1 replays the whole week.
///
/// Method. The real swaps of a week (data/weeks/<week>.csv) are replayed through a v4 pool with the real
/// HurdleHook and two vaults (Patient static, Chaser re-centering), exactly as test/Replay.t.sol does. At every
/// hourly settlement the test computes par the way Replay does (compounding bench / startNav from the vault's
/// own Settled event) and compares it with a REFERENCE par read from a committed fixture.
///
/// The reference is independent of all Solidity here. data/par_reference_exact.py derives it from the swap CSV alone,
/// in exact Decimal arithmetic: pool tick per swap, the hook's TWAP as the oracle's NatSpec describes it
/// (per-block accumulator, 60 s ring, 30-minute window, floor rounding), the price at that tick (no TickMath),
/// then par = compounded (2 s1 + fees) / (2 s0) with v4's swap-to-price fee rule and NO fee cap. The
/// fixture also lists the reference TWAP tick, and the test requires the hook's tick to be exactly equal, so a
/// bug in the oracle or in the tick-to-price step cannot hide behind an agreeing par.
///
/// Fixture provenance (reproduce / verify):
///   python3 -I data/par_reference_exact.py generate   # rewrites data/par_reference_exact/<week>.csv
///   python3 -I data/par_reference_exact.py check      # fails if a committed fixture differs from a fresh regeneration
/// Two hash checks bind the pieces together: (1) each fixture's first line carries sha256 of the swap CSV it was
/// derived from, and the test refuses to run if the CSV it replays hashes differently; (2) the fixture's own
/// sha256 is pinned below, so it cannot be regenerated to fit a changed contract without editing this file.
///
/// Profiles. Default `forge test`: the first SLICE settlements (a day) of each week. `REPLAY=1 forge test
/// --match-contract ParMatchesOffchain` runs every settlement of every week (about 25 s per week).
contract ExactPar is ReplayHarnessV9 {
    /// 0.001 bp of par (par starts at 1e18): 1e-7 relative.
    uint256 constant TOL_E18 = 1e11;
    uint256 constant SLICE = 24;

    // sha256 of the committed fixtures (see "Fixture provenance").
    bytes32 constant FIXTURE_RANGE = 0xf79b9d444377df3ec481b890a07274665cadb57485415ae260e93f1f76d925a1;
    bytes32 constant FIXTURE_DOWN = 0x70d1bdfe994cabddc4841c1886da3d5f67fae10079aaedbb8f0b9c7af5ce6de3;
    bytes32 constant FIXTURE_VOLATILE = 0x178503ddcec09bd13e862c8173a0bfa6892d10827d720576e3bc76fc8bfb1c1c;
    /// the last 31 hours of the volatile week (data/weeks/2026-10-24-tail.csv, the same swaps): all six hours the v8 cap clipped
    bytes32 constant FIXTURE_TAIL = 0x404a094c9138a866bd9233ff5c8efe97a2503bb95a5a10f74be2b958fc6bf072;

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

    /// The week the v8 cap clipped: run past the first clipped settlement (k = 140) in the default profile.
    function test_parMatchesOffchain_volatileTail_allSixClippedHours() public {
        _run("2026-10-24-tail", FIXTURE_TAIL, type(uint256).max);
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

    function test_parMatchesOffchain_volatileWeek_full() public {
        _requireReplayFlag();
        _run("2026-10-24", FIXTURE_VOLATILE, type(uint256).max);
    }

    // ---- the pool-history fixture is sound ------------------------------------------------------------------

    /// The fixture is a faithful record of the generator's contract: its swap-CSV hash must match.
    function test_fixtureHashesMatchTheSwapData() public view {
        _checkHashes("2026-10-31", FIXTURE_RANGE);
        _checkHashes("2026-11-07", FIXTURE_DOWN);
        _checkHashes("2026-10-24", FIXTURE_VOLATILE);
        _checkHashes("2026-10-24-tail", FIXTURE_TAIL);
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
        string memory text = vm.readFile(string.concat("data/par_reference_exact/", week, ".csv"));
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

/// The closed form, on its own (cheap setUp, so the fuzz is fast).
contract ExactParClosedForm is Test, Deployers {
    HurdleVaultV9 internal vault;

    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) = HookMiner.find(address(this), flags, type(HurdleHook).creationCode, abi.encode(manager));
        HurdleHook hook = new HurdleHook{salt: salt}(manager);
        (key,) = initPool(currency0, currency1, IHooks(address(hook)), 3000, 60, SQRT_PRICE_1_1);
        vault = new HurdleVaultV9(manager, key, address(0xC0), 2000, 200, 50, 3600, 0);
    }

    // ---- the cap is gone: closed form, no clipping, any fee growth -----------------------------------------

    /// par(nav0, s0, s1, dfg) = nav0*(s1/s0) + L*(dfg0*P1 + dfg1) for ANY dfg, however large. (The v8 vault clipped the
    /// fee term at 80% APR of nav0 x elapsed; this vault has no elapsed argument at all.)
    function testFuzz_benchmarkIsTheClosedFormWithNoCap(uint128 nav0, uint64 tick0, uint64 tick1, uint128 dfg0, uint128 dfg1)
        public
    {
        nav0 = uint128(bound(nav0, 1e6, 1e30));
        int24 t0 = int24(int256(bound(tick0, 0, 100_000)) - 50_000);
        int24 t1 = int24(int256(bound(tick1, 0, 100_000)) - 50_000);
        uint160 s0 = TickMath.getSqrtPriceAtTick(t0);
        uint160 s1 = TickMath.getSqrtPriceAtTick(t1);
        uint256 l = FullMath.mulDiv(nav0, 1 << 96, 2 * uint256(s0));
        uint256 expect = FullMath.mulDiv(l, 2 * uint256(s1), 1 << 96)
            + FullMath.mulDiv(FullMath.mulDiv(FullMath.mulDiv(l, dfg0, 1 << 128), s1, 1 << 96), s1, 1 << 96)
            + FullMath.mulDiv(l, dfg1, 1 << 128);
        assertEq(vault.benchmark(nav0, s0, s1, dfg0, dfg1), expect);
    }

    /// A fee burst of 185% APR for one hour (the volatile week's worst) is credited in full: 21 bp of nav0.
    function test_aFeeBurstAboveTheOldCapIsCreditedInFull() public {
        HurdleVaultV9 v = vault;
        uint160 s = TickMath.getSqrtPriceAtTick(0);
        uint256 nav0 = 1e24;
        uint256 l = nav0 / 2; // price 1
        uint256 burst = nav0 * 185 / 100 / 8760; // 185% APR for an hour, in token1
        uint256 dfg1 = FullMath.mulDiv(burst, 1 << 128, l);
        assertApproxEqAbs(v.benchmark(nav0, s, s, 0, dfg1), nav0 + burst, 1e3);
        assertGt(burst, nav0 * 80 / 100 / 8760 * 2, "more than 2x what the v8 cap allowed for that hour");
    }

}
