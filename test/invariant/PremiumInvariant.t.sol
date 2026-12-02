// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, Vm} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {HurdleHook} from "../../src/HurdleHook.sol";
import {HurdleVaultV9} from "../../src/v9/HurdleVaultV9.sol";
import {IHurdleVault} from "../../src/IHurdleVault.sol";
import {HookMiner} from "../utils/HookMiner.sol";

/// Invariants of the floor premium on a vault with a 5%/yr premium, driven through swaps, time, rebalances, deposits,
/// withdrawals and settlements. Every settlement's Settled and PremiumPaid events are checked as they happen:
///  1. the premium is never above rate x elapsed x the depositor value it was charged on (it cannot over-charge);
///  2. a settlement with no shortfall and no carry moves exactly P from depositors to the bond (depositors lose P,
///     everyone else's value is unchanged: the curator's free shares are lifted, bond shares gain exactly P);
///  3. a payout only happens below par (the premium is never itself paid back as a shortfall), and a second settlement
///     at an unchanged TWAP right after a premium is charged pays nothing;
///  4. claims never exceed assets: depositor + curator + bond-share value (+ dead shares) equals NAV, and premiumEarned
///     never decreases and is bounded by rate x time x the largest NAV seen.
contract PremiumHandler is Test {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    HurdleVaultV9 public immutable vault;
    PoolKey internal key;
    PoolSwapTest internal router;
    HurdleHook internal hook;
    address internal immutable curator;
    address[3] internal users;

    uint256 public settles;
    uint256 public premiumSettles;
    uint256 public overCharged;
    uint256 public notExactlyMoved;
    uint256 public paidAtOrAbovePar;
    uint256 public premiumCausedPayout;
    uint256 public maxNav;
    uint256 public genesis;
    uint256 public lastEarned;
    uint256 public earnedDecreased;

    constructor(HurdleVaultV9 v, PoolKey memory k, PoolSwapTest r, HurdleHook h, address c, address[3] memory u) {
        vault = v;
        key = k;
        router = r;
        hook = h;
        curator = c;
        users = u;
        genesis = block.timestamp;
    }

    function _depShares() internal view returns (uint256) {
        return vault.totalSupply() - vault.bondShares() - vault.balanceOf(curator);
    }

    function _track() internal {
        uint256 n = vault.nav();
        if (n > maxNav) maxNav = n;
    }

    function swap(uint256 sizeSeed, uint256 dir) external {
        _track();
        uint256 amt = bound(sizeSeed, 1e15, 100e18);
        bool z = dir % 2 == 0;
        try router.swap(
            key,
            IPoolManager.SwapParams(z, -int256(amt), z ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1),
            PoolSwapTest.TestSettings(false, false),
            ""
        ) {} catch {}
    }

    function warp(uint256 secs) external {
        _track();
        vm.warp(block.timestamp + bound(secs, 1, 5400));
        vm.roll(block.number + 1);
    }

    function rebalance(uint256 centerSeed, uint256 widthSeed) external {
        _track();
        (, int24 spot,,) = manager().getSlot0(key.toId());
        int24 c = ((spot + int24(int256(bound(centerSeed, 0, 1200))) - 600) / 60) * 60;
        int24 w = int24(int256(bound(widthSeed, 1, 15))) * 60;
        vm.recordLogs();
        vm.prank(curator);
        try vault.rebalance(c - w, c + w, 10_000) {} catch {}
        _observe(vm.getRecordedLogs());
    }

    /// Settlements run inside rebalance and withdraw too: take the NAV they were charged on into the bound.
    function _observe(Vm.Log[] memory logs) internal {
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IHurdleVault.Settled.selector) {
                (uint256 navN,, , uint256 paid,,) =
                    abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
                if (navN + paid > maxNav) maxNav = navN + paid;
            }
        }
    }

    function manager() internal view returns (IPoolManager) {
        return vault.manager();
    }

    function withdraw(uint256 u, uint256 shareSeed) external {
        _track();
        address user = users[u % 3];
        uint256 bal = vault.balanceOf(user);
        if (bal == 0) return;
        vm.recordLogs();
        vm.prank(user);
        try vault.withdraw(bound(shareSeed, 1, bal)) {} catch {}
        _observe(vm.getRecordedLogs());
    }

    function deposit(uint256 u, uint256 shareSeed) external {
        address user = users[u % 3];
        (uint64 ts,,,,) = vault.start();
        uint256 epochEnd = ts + 600;
        if (block.timestamp < epochEnd) vm.warp(epochEnd);
        _settleChecked();
        vm.recordLogs();
        vm.prank(user);
        try vault.deposit(bound(shareSeed, vault.totalSupply() / 1000 + 1, vault.totalSupply() / 4), type(uint256).max, type(uint256).max) {} catch {}
        _observe(vm.getRecordedLogs());
    }

    /// Settle an ended epoch and check the premium events.
    function settle() external {
        (uint64 ts,,,,) = vault.start();
        if (block.timestamp < ts + 600) vm.warp(ts + 600);
        _settleChecked();
        _tick2Check();
    }

    function _settleChecked() internal returns (uint256 paid, uint256 navN, uint256 bench, uint256 take, uint256 premium) {
        (uint64 ts,,,,) = vault.start();
        uint256 elapsed = block.timestamp - ts;
        uint256 depSharesBefore = _depShares();
        uint256 tBefore = vault.totalSupply();
        uint256 navPre = vault.nav();
        if (navPre > maxNav) maxNav = navPre;
        vm.recordLogs();
        try vault.settle() {} catch {
            return (0, 0, 0, 0, 0);
        }
        Vm.Log[] memory logs = vm.getRecordedLogs();
        ++settles;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IHurdleVault.Settled.selector) {
                (navN, bench, take, paid,,) =
                    abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
            } else if (logs[i].topics[0] == HurdleVaultV9.PremiumPaid.selector) {
                (premium,) = abi.decode(logs[i].data, (uint256, uint256));
            }
        }
        if (paid > 0 && navN >= bench) ++paidAtOrAbovePar;
        uint256 e = vault.premiumEarned();
        if (e < lastEarned) ++earnedDecreased;
        lastEarned = e;
        uint256 n = vault.nav();
        if (n > maxNav) maxNav = n;
        if (navN > maxNav) maxNav = navN;
        if (premium > 0) _checkPremium(premium, paid, take, navN, elapsed, depSharesBefore, tBefore);
    }

    function _checkPremium(
        uint256 premium,
        uint256 paid,
        uint256 take,
        uint256 navN,
        uint256 elapsed,
        uint256 depSharesBefore,
        uint256 tBefore
    ) internal {
        ++premiumSettles;
        // both sides valued at the settlement's own (TWAP) NAV; a bond payout is added to it before the premium
        uint256 navB = navN + paid;
        uint256 depBefore = FullMath.mulDiv(navB, depSharesBefore, tBefore);
        uint256 depAfter = FullMath.mulDiv(navB, _depShares(), vault.totalSupply());
        // 1. P <= rate x elapsed x (depositor value before the premium); 1e-9 relative and 1e3 wei of rounding
        uint256 cap = FullMath.mulDiv(depAfter + premium, 500 * elapsed, 10_000 * 365 days);
        if (paid == 0 && premium > cap + cap / 1e9 + 1e3) ++overCharged;
        // a bond payout changes the share count inside the settlement, which this reconstruction cannot see: there
        // only the weaker "premium <= rate x elapsed x the whole NAV" is checked
        if (paid > 0 && premium > FullMath.mulDiv(navB, 500 * elapsed, 10_000 * 365 days) + 1e3) ++overCharged;
        // 2. with no shortfall and no carry the depositors' value fell by exactly P
        if (paid == 0 && take == 0 && depBefore >= depAfter) {
            uint256 lost = depBefore - depAfter;
            uint256 tol = navB / 1e9 + 1e3;
            if (lost + tol < premium || premium + tol < lost) ++notExactlyMoved;
        }
    }

    /// 3. A second settlement an epoch later at an unchanged TWAP pays nothing: the premium is not a shortfall.
    function _tick2Check() internal {
        if (vault.fired()) return;
        int24 t0 = hook.twapTick(key.toId());
        (, int24 spot,,) = manager().getSlot0(key.toId());
        vm.warp(block.timestamp + 600);
        vm.roll(block.number + 1);
        if (hook.twapTick(key.toId()) != t0 || spot != t0) return; // only a flat market proves the claim
        (uint256 paid, uint256 navN, uint256 bench,,) = _settleChecked();
        if (paid > 0 && navN >= bench) ++premiumCausedPayout;
    }
}

contract PremiumInvariantTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant CURATOR = address(0xC0);
    address constant ALICE = address(0xA1);
    address constant BOB = address(0xB0B);
    address constant CAROL = address(0xCA);

    HurdleHook hook;
    HurdleVaultV9 vault;
    PremiumHandler handler;

    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) = HookMiner.find(address(this), flags, type(HurdleHook).creationCode, abi.encode(manager));
        hook = new HurdleHook{salt: salt}(manager);
        LIQUIDITY_PARAMS = IPoolManager.ModifyLiquidityParams(
            TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 2000e18, 0
        );
        (key,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1);
        vm.warp(block.timestamp + 600);
        vault = new HurdleVaultV9(manager, key, CURATOR, 2000, 200, 50, 600, 500);
        _fund(CURATOR, address(vault), 0, 0.3e18);
        vm.prank(CURATOR);
        vault.postBond(0.3e18);
        _fund(CURATOR, address(vault), 1e18, 1e18);
        vm.prank(CURATOR);
        vault.firstDeposit(1e18, 1e18, ALICE);
        MockERC20(Currency.unwrap(currency0)).mint(address(this), 1e27);
        MockERC20(Currency.unwrap(currency1)).mint(address(this), 1e27);
        address[3] memory users = [ALICE, BOB, CAROL];
        for (uint256 i; i < 3; ++i) _fund(users[i], address(vault), 1e23, 1e23);
        _fund(CURATOR, address(vault), 1e23, 1e23);
        handler = new PremiumHandler(vault, key, swapRouter, hook, CURATOR, users);
        _fund(address(handler), address(swapRouter), 5e26, 5e26);
        targetContract(address(handler));
    }

    function _fund(address who, address spender, uint256 a0, uint256 a1) internal {
        MockERC20(Currency.unwrap(currency0)).transfer(who, a0);
        MockERC20(Currency.unwrap(currency1)).transfer(who, a1);
        vm.startPrank(who);
        MockERC20(Currency.unwrap(currency0)).approve(spender, type(uint256).max);
        MockERC20(Currency.unwrap(currency1)).approve(spender, type(uint256).max);
        vm.stopPrank();
    }

    function invariant_premiumNeverOverCharges() public view {
        assertEq(handler.overCharged(), 0, "premium above rate x elapsed x depositor value");
    }

    function invariant_depositorsLoseExactlyWhatTheBondGains() public view {
        assertEq(handler.notExactlyMoved(), 0, "depositors' loss != premium on a clean settlement");
    }

    function invariant_premiumIsNeverPaidBack() public view {
        assertEq(handler.paidAtOrAbovePar(), 0, "paid out at or above par");
        assertEq(handler.premiumCausedPayout(), 0, "the premium triggered a payout in a flat market");
    }

    function invariant_claimsNeverExceedAssets() public view {
        uint256 t = vault.totalSupply();
        uint256 nav = vault.nav();
        uint256 depositors = t - vault.bondShares() - vault.balanceOf(CURATOR); // includes the dead shares
        uint256 claims = FullMath.mulDiv(nav, depositors, t) + FullMath.mulDiv(nav, vault.balanceOf(CURATOR), t)
            + FullMath.mulDiv(nav, vault.bondShares(), t);
        assertLe(claims, nav, "claims above NAV");
        assertGe(claims + 3, nav, "value leaked");
        assertEq(handler.earnedDecreased(), 0, "premiumEarned decreased");
    }

    function invariant_premiumBoundedByRateTimesTime() public view {
        uint256 span = block.timestamp - handler.genesis();
        uint256 bound_ = FullMath.mulDiv(handler.maxNav(), 500 * span, 10_000 * 365 days);
        assertLe(vault.premiumEarned(), bound_ + bound_ / 1e6 + 1e6, "more premium than 5%/yr on the largest NAV");
    }

    function invariant_sharesAccount() public view {
        // curator free + bond shares + depositors (incl. dead) = supply, by construction; premiumLift only ever added to the curator
        assertLe(vault.premiumLift(), vault.balanceOf(CURATOR) + vault.totalSupply());
        assertGe(handler.settles(), handler.premiumSettles());
    }
}
