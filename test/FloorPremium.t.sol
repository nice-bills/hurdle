// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {HurdleVaultV9} from "../src/v9/HurdleVaultV9.sol";
import {HurdleVaultFactoryV9} from "../src/v9/HurdleVaultFactoryV9.sol";
import {HurdleVaultCodeV9} from "../src/v9/HurdleVaultCodeV9.sol";
import {BackedCuratorV9, BackedCuratorFactoryV9, IBackedVaultFactoryV9} from "../src/v9/BackedCuratorV9.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {BackedBaseV9} from "./v9/BackedCuratorV9.t.sol";

/// The floor premium (research/v9-design.md section 2). Definition under test:
///   at every settlement, AFTER the shortfall check, depositor shares pay premiumBps/yr x elapsed of their NAV into the
///   bond, by minting locked bond shares sized so depositor value falls by exactly P; the curator's free shares are
///   lifted by the same factor (value unchanged). Depositors therefore end an epoch at "par minus the premium",
///   a shortfall is still paid 100% before the premium, and the premium itself is never a shortfall.
contract FloorPremiumTest is BackedBaseV9 {
    uint256 constant YEAR = 365 days;
    uint32 constant EPOCH = 3600;

    HurdleVaultV9 v;

    function _vault(uint16 prem, uint256 bond) internal returns (HurdleVaultV9 nv) {
        nv = new HurdleVaultV9(manager, key, CURATOR, 2000, 200, 50, EPOCH, prem);
        _fund(CURATOR, address(nv), 0, bond);
        vm.prank(CURATOR);
        nv.postBond(bond);
        _fund(CURATOR, address(nv), 10e18, 10e18);
        vm.prank(CURATOR);
        nv.firstDeposit(10e18, 10e18, ALICE);
    }

    function _depValue(HurdleVaultV9 x) internal view returns (uint256) {
        uint256 t = x.totalSupply();
        return FullMath.mulDiv(x.nav(), t - x.bondShares() - x.balanceOf(CURATOR), t);
    }

    function _settleAt(HurdleVaultV9 x, uint256 ts) internal returns (uint256 navN, uint256 bench, uint256 paid) {
        vm.warp(ts);
        vm.recordLogs();
        x.settle();
        (navN, bench,, paid,,) = _lastSettled();
    }

    // ---- bounds ---------------------------------------------------------------------------------------------

    function test_premiumIsBounded() public {
        vm.expectRevert(bytes("PREMIUM"));
        new HurdleVaultV9(manager, key, CURATOR, 2000, 200, 50, EPOCH, 501);
        HurdleVaultV9 x = new HurdleVaultV9(manager, key, CURATOR, 2000, 200, 50, EPOCH, 500);
        assertEq(x.premiumBps(), 500);
        assertEq(x.MAX_PREMIUM_BPS(), 500);
    }

    function test_zeroPremiumChangesNothing() public {
        v = _vault(0, 2e18);
        uint256 supply = v.totalSupply();
        _settleAt(v, block.timestamp + EPOCH);
        assertEq(v.totalSupply(), supply);
        assertEq(v.bondShares(), 0);
        assertEq(v.premiumEarned(), 0);
    }

    // ---- accounting ---------------------------------------------------------------------------------------

    /// A vault exactly at par for an epoch: depositors pay P = D x rate x elapsed / year, the bond gains P, and nobody
    /// else moves. All three are checked in value (token1 at TWAP), with rounding of a few wei.
    function test_premiumMovesValueFromDepositorsToTheBond() public {
        v = _vault(400, 2e18);
        uint256 d0 = _depValue(v);
        uint256 b0 = v.bondValue();
        uint256 navBefore = v.nav();
        (, uint256 bench, uint256 paid) = _settleAt(v, block.timestamp + EPOCH);
        assertEq(paid, 0, "at par nobody is paid");
        assertGe(navBefore, bench - 1e6);
        uint256 expectP = FullMath.mulDiv(d0, 400 * uint256(EPOCH), 10_000 * YEAR);
        uint256 d1 = _depValue(v);
        uint256 b1 = v.bondValue();
        assertApproxEqAbs(d0 - d1, expectP, 1e6, "depositors paid exactly the premium");
        assertApproxEqAbs(b1 - b0, expectP, 1e6, "the bond received exactly what they paid");
        assertApproxEqAbs(v.premiumEarned(), expectP, 1e6, "premiumEarned");
        assertEq(v.balanceOf(CURATOR), 0, "no curator free shares were created from nothing");
        assertGt(v.bondShares(), 0, "premium is locked bond shares");
    }

    /// Curator free shares neither pay nor earn: their VALUE is unchanged (they are lifted by the dilution).
    function test_curatorFreeSharesPayNothing() public {
        v = _vault(500, 2e18);
        // the curator holds free shares: it deposits in the window like anyone
        _fund(CURATOR, address(v), 10e18, 10e18);
        vm.startPrank(CURATOR);
        v.deposit(3e18, 10e18, 10e18);
        vm.stopPrank();
        uint256 c0 = v.balanceOf(CURATOR);
        assertGt(c0, 0);
        uint256 cv0 = FullMath.mulDiv(v.nav(), c0, v.totalSupply());
        _settleAt(v, block.timestamp + EPOCH);
        uint256 cv1 = FullMath.mulDiv(v.nav(), v.balanceOf(CURATOR), v.totalSupply());
        assertGt(v.balanceOf(CURATOR), c0, "lifted");
        assertEq(v.premiumLift(), v.balanceOf(CURATOR) - c0, "the lift is recorded for BackedCurator");
        assertApproxEqAbs(cv1, cv0, 1e6, "curator value unchanged by the premium");
    }

    /// Over many epochs at par: the premium compounds on the depositors only, the bond never pays it back out as a
    /// shortfall, and (depositors + bond + curator) value always equals NAV.
    function test_premiumIsNeverPaidBackAsAShortfall() public {
        v = _vault(500, 2e18);
        uint256 ts = block.timestamp;
        uint256 bondPrev = v.bondValue();
        for (uint256 i; i < 48; ++i) {
            ts += EPOCH;
            (,, uint256 paid) = _settleAt(v, ts);
            assertEq(paid, 0, "the premium triggered a payout");
            uint256 bv = v.bondValue();
            assertGe(bv + 1e6, bondPrev, "bond shrank while the vault was at par");
            bondPrev = bv;
            uint256 t = v.totalSupply();
            uint256 dep = _depValue(v);
            uint256 bondSh = FullMath.mulDiv(v.nav(), v.bondShares(), t);
            assertApproxEqAbs(dep + bondSh + FullMath.mulDiv(v.nav(), v.balanceOf(CURATOR), t), v.nav(), 1e3);
        }
        // 48h at 5%: depositors paid ~ 5% x 2/365 of their value
        uint256 expected = FullMath.mulDiv(20e18, 500 * 48 * uint256(EPOCH), 10_000 * YEAR);
        assertApproxEqRel(v.premiumEarned(), expected, 0.002e18);
    }

    /// A shortfall vs par is still paid 100% from the bond; the premium is charged after it, so the depositor ends at
    /// par x (1 - rate x elapsed/yr) and the bond is down by the shortfall and up by the premium.
    function test_shortfallIsStillPaidInFullThenPremium() public {
        vault = _vault(500, 6e18);
        v = vault;
        uint256 t = v.totalSupply();
        uint256 f0 = FullMath.mulDiv(1e18, t - v.bondShares() - v.balanceOf(CURATOR), t);
        (uint64 ts0,,,,) = v.start();
        vm.recordLogs();
        _recenter(v, 120); // a narrow range on a one-way trend: impermanent loss, below par
        int24 tick;
        for (uint256 i; i < 10; ++i) {
            tick += 100;
            _moveTo(tick);
        }
        vm.warp(block.timestamp + EPOCH);
        v.settle();
        (uint256 navN, uint256 bench,, uint256 paid,,) = _lastSettled();
        assertLt(navN, bench, "scenario: below par");
        assertGt(paid, 0, "shortfall paid");
        uint256 owed = FullMath.mulDiv(bench - navN, f0, 1e18);
        assertApproxEqRel(paid, owed, 0.0001e18, "100% of the depositors' share of the shortfall");
        uint256 elapsed = block.timestamp - ts0;
        uint256 claim = FullMath.mulDiv(bench, f0, 1e18);
        uint256 expect = claim - FullMath.mulDiv(claim, 500 * elapsed, 10_000 * YEAR);
        assertApproxEqRel(_depValue(v), expect, 0.0001e18, "depositor ends at par minus the premium");
        // the next epoch at an unchanged price owes nothing: the premium is not a shortfall
        (,, uint256 paid2) = _settleAt(v, block.timestamp + EPOCH);
        assertEq(paid2, 0);
    }

    function test_noPremiumOnceFired() public {
        vault = _vault(500, 0.6e18);
        int24 tick;
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) tick = _losingEpoch(tick);
        assertTrue(vault.fired(), "scenario must fire the curator");
        uint256 earned = vault.premiumEarned();
        uint256 supply = vault.totalSupply();
        _settleAt(vault, block.timestamp + 10 * EPOCH);
        assertEq(vault.premiumEarned(), earned, "a fired vault charges no premium");
        assertEq(vault.totalSupply(), supply);
    }

    /// A deposit re-baseline settles part-way: premium accrues for that part only, never twice for the same seconds.
    function test_depositRebaselineAccruesOnlyItsInterval() public {
        v = _vault(500, 2e18);
        uint256 ts = block.timestamp;
        _settleAt(v, ts + EPOCH); // epoch 1 settled: premium for EPOCH seconds
        uint256 e1 = v.premiumEarned();
        uint256 d1 = _depValue(v);
        // a newcomer deposits 2 min after the settle: re-baselines par, accruing 120 s of premium
        vm.warp(ts + EPOCH + 120);
        address bob = address(0xB0B);
        _fund(bob, address(v), 12e18, 12e18);
        vm.prank(bob);
        v.deposit(1e18, 12e18, 12e18);
        uint256 e2 = v.premiumEarned();
        assertApproxEqRel(e2 - e1, FullMath.mulDiv(d1, 500 * 120, 10_000 * YEAR), 0.01e18, "120 s of premium, not an epoch");
        // the rest of the epoch accrues the rest, on the (larger) depositor base
        uint256 d2 = _depValue(v);
        _settleAt(v, ts + 2 * EPOCH);
        uint256 e3 = v.premiumEarned();
        assertApproxEqRel(e3 - e2, FullMath.mulDiv(d2, 500 * (EPOCH - 120), 10_000 * YEAR), 0.01e18, "the other 3480 s");
    }

    // ---- BackedCurator --------------------------------------------------------------------------------------

    function _backedWith(uint16 prem) internal {
        t0 = MockERC20(Currency.unwrap(currency0));
        t1 = MockERC20(Currency.unwrap(currency1));
        (address k0, address k1) = HurdleVaultCodeV9.deploy();
        HurdleVaultFactoryV9 f = new HurdleVaultFactoryV9(manager, _hooks(), k0, k1, keccak256(type(HurdleVaultV9).creationCode));
        bf = new BackedCuratorFactoryV9(IBackedVaultFactoryV9(address(f)));
        backed = bf.create(key, 2000, 200, 50, EPOCH, prem, OP, 1000, "Hurdle Backing: Premium");
        vault = HurdleVaultV9(payable(address(backed.vault())));
    }

    /// Backers earn the premium: bond per token rises at the premium rate, with no carry and no payout.
    function test_backedBondPerTokenRisesWithThePremium() public {
        _backedWith(500);
        _open(2e18);
        assertEq(backed.vault().premiumBps(), 500);
        uint256 bpt0 = backed.bondPerToken();
        uint256 ts = block.timestamp;
        for (uint256 i; i < 24; ++i) {
            ts += EPOCH;
            vm.warp(ts);
            vm.prank(KEEPER);
            vault.settle();
        }
        uint256 bpt1 = backed.bondPerToken();
        assertGt(bpt1, bpt0, "bond per token rose");
        // 24h of 5% on ~20e18 of depositor value, into a 2e18 bond: ~ 5% x 20 x 24/8760 / 2 = 0.137% of the bond
        uint256 expectGain = FullMath.mulDiv(bpt0, 500 * 10 * 24, 8760 * 10_000); // x10: depositors are 10x the bond
        assertApproxEqRel(bpt1 - bpt0, expectGain, 0.03e18, "backer yield = premium x depositor NAV / bond");
        assertEq(backed.carryUnits(), 0, "premium is not carry");
        assertGt(backed.premiumYieldBps(), 0);
    }

    /// The curator's free-share lift is a rebase: it adds shares to BackedCurator's carry pool but no units, so the
    /// operator's cut and the backers' accumulator are not paid on it, and every claim keeps its value.
    function test_backedLiftIsNotCarry() public {
        _backedWith(500);
        _open(2e18);
        _gain(); // the curator earns carry: free shares in BackedCurator
        _back(B1, 1e6); // any backer action syncs the carry pool
        uint256 units = backed.carryUnits();
        uint256 opUnits = backed.operatorUnits();
        uint256 shares = backed.carryShares();
        assertGt(shares, 0, "scenario: carry exists");
        uint256 val0 = FullMath.mulDiv(vault.nav(), shares, vault.totalSupply());
        vm.warp(block.timestamp + EPOCH);
        vm.prank(KEEPER);
        vault.settle();
        assertGt(vault.premiumLift(), 0, "scenario: the lift happened");
        _back(B1, 1e6); // any backer action syncs the carry pool
        assertEq(backed.carryUnits(), units, "no units minted from a rebase");
        assertEq(backed.operatorUnits(), opUnits, "the operator takes no cut of a rebase");
        assertGt(backed.carryShares(), shares, "shares lifted");
        uint256 val1 = FullMath.mulDiv(vault.nav(), backed.carryShares(), vault.totalSupply());
        assertApproxEqRel(val1, val0, 0.0005e18, "carry value unchanged by the premium");
    }

    /// BackedCurator remembers the lift it has already seen: after each sync liftSeen equals the vault's premiumLift,
    /// so a second premium settlement is not counted twice.
    function test_backedLiftSeenTracksThePremiumLift() public {
        _backedWith(500);
        _open(2e18);
        _gain(); // the curator needs free shares for the lift to exist
        _back(B1, 1e6);
        for (uint256 i; i < 3; ++i) {
            vm.warp(block.timestamp + EPOCH);
            vm.prank(KEEPER);
            vault.settle();
            _back(B1, 1e6); // syncs
            assertEq(backed.liftSeen(), vault.premiumLift(), "liftSeen follows premiumLift");
        }
        assertGt(vault.premiumLift(), 0);
    }

    /// premiumYieldBps = premiumBps x depositor NAV / bond value (what backers earn from the premium alone).
    function test_premiumYieldBpsIsPremiumTimesDepositorNavOverBond() public {
        _backedWith(300);
        _open(2e18);
        _gain(); // the backed curator holds free (carry) shares: they are not depositors
        _back(B1, 1e6);
        assertGt(vault.balanceOf(address(backed)), 0);
        uint256 t = vault.totalSupply();
        uint256 dep = t - vault.bondShares() - vault.balanceOf(address(backed));
        uint256 expected = FullMath.mulDiv(FullMath.mulDiv(vault.nav(), dep, t), 300, backed.bondValue());
        assertGt(expected, 0);
        assertEq(backed.premiumYieldBps(), expected);
    }
}
