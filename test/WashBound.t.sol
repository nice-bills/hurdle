// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console} from "forge-std/Test.sol";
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
import {Position} from "v4-core/src/libraries/Position.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleVaultV9} from "../src/v9/HurdleVaultV9.sol";
import {HookMiner} from "./utils/HookMiner.sol";

/// The wash bound (research/exact-par.md). Par is exact, so a cross-block wash trade raises par by the fee growth it
/// creates and an idle vault is "below par" by L_v * dfg. The attacker is a depositor with share alpha of the vault, an
/// LP with liquidity La, next to third-party LPs with L3. With F the wash fee volume the attacker's net is
///
///     alpha * L_v/(L3+La) * F  -  L3/(L3+La) * F  =  F * (alpha*L_v - L3) / (L3 + La)
///
/// (it recycles its own LP share of F; third parties keep theirs). The vault admits a deposit only while
/// L_v <= MAX_DEPTH_BPS (50%) of the pool's in-range liquidity outside the vault, so L3 >= 2 L_v >= 2 alpha L_v and the
/// net is negative for every attacker whose liquidity is not what the check counted as depth. The fuzz below measures
/// the attacker's whole-portfolio change (wallet + LP position + vault shares) and requires it to be <= 0.
contract WashBoundTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant CURATOR = address(0xC0);
    address constant ALICE = address(0xA1); // the honest depositor
    address constant THIRD = address(0x3333); // third-party LP
    uint32 constant EPOCH = 3600;
    uint256 constant BLOCK_TIME = 30;
    int24 constant SPACING = 60;
    uint256 constant NAV_HALF = 5e18; // the vault holds 5e18 of each token: L_v = 5e18 at price 1

    HurdleHook hook;
    HurdleVaultV9 vault;
    MockERC20 t0;
    MockERC20 t1;
    int24 lo;
    int24 hi;

    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) = HookMiner.find(address(this), flags, type(HurdleHook).creationCode, abi.encode(manager));
        hook = new HurdleHook{salt: salt}(manager);
        lo = TickMath.minUsableTick(SPACING);
        hi = TickMath.maxUsableTick(SPACING);
        (key,) = initPool(currency0, currency1, IHooks(address(hook)), 3000, SPACING, SQRT_PRICE_1_1);
        t0 = MockERC20(Currency.unwrap(currency0));
        t1 = MockERC20(Currency.unwrap(currency1));
    }

    // ---------------------------------------------------------------------------------------------------------
    // helpers

    function _lp(address who, uint256 liq) internal {
        if (liq == 0) return;
        t0.transfer(who, liq * 2);
        t1.transfer(who, liq * 2);
        vm.startPrank(who);
        t0.approve(address(modifyLiquidityRouter), type(uint256).max);
        t1.approve(address(modifyLiquidityRouter), type(uint256).max);
        modifyLiquidityRouter.modifyLiquidity(
            key, IPoolManager.ModifyLiquidityParams(lo, hi, int256(liq), bytes32(uint256(uint160(who)))), ZERO_BYTES
        );
        vm.stopPrank();
    }

    function _collect(address who) internal {
        vm.prank(who);
        modifyLiquidityRouter.modifyLiquidity(
            key, IPoolManager.ModifyLiquidityParams(lo, hi, 0, bytes32(uint256(uint160(who)))), ZERO_BYTES
        );
    }

    function _history() internal {
        for (uint256 i; i < 25; ++i) {
            vm.warp(block.timestamp + 60);
            vm.roll(block.number + 1);
            _wash(1e12);
        }
        vm.warp(block.timestamp + 60);
        vm.roll(block.number + 1);
    }

    /// One round trip in one block: sell `amt` token0, buy back to the starting price.
    function _wash(uint256 amt) internal {
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(true, -int256(amt), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
    }

    /// Third-party depth L3 and attacker depth La, then an idle vault (bond 20%) whose depositor shares are split
    /// alphaBps to the attacker (this contract) and the rest to ALICE.
    function _setup(uint256 l3, uint256 la, uint256 alphaBps) internal {
        _lp(THIRD, l3);
        _lp(address(this), la);
        _history();
        vault = new HurdleVaultV9(manager, key, CURATOR, 2000, 200, 50, EPOCH, 0);
        t1.transfer(CURATOR, 2e18);
        t0.transfer(CURATOR, NAV_HALF);
        t1.transfer(CURATOR, NAV_HALF);
        vm.startPrank(CURATOR);
        t0.approve(address(vault), type(uint256).max);
        t1.approve(address(vault), type(uint256).max);
        vault.postBond(2e18);
        uint256 shares = vault.firstDeposit(NAV_HALF, NAV_HALF, ALICE);
        vm.stopPrank();
        vm.prank(ALICE);
        vault.transfer(address(this), shares * alphaBps / 10_000);
    }

    /// Attacker's wealth in token1 (price ~1): wallet, LP position incl. fees, and its vault shares.
    function _wealth() internal returns (uint256 w) {
        uint128 liq = manager.getPositionLiquidity(
            key.toId(),
            Position.calculatePositionKey(
                address(modifyLiquidityRouter), lo, hi, bytes32(uint256(uint160(address(this))))
            )
        );
        if (liq > 0) _collect(address(this));
        (uint160 s,,,) = manager.getSlot0(key.toId());
        w = _val(t0.balanceOf(address(this)), t1.balanceOf(address(this)), s);
        if (liq > 0) {
            (uint256 a0, uint256 a1) = _amounts(s, liq);
            w += _val(a0, a1, s);
        }
        uint256 sh = vault.balanceOf(address(this));
        if (sh > 0) {
            (uint256 p0, uint256 p1) = vault.previewWithdraw(sh);
            w += _val(p0, p1, s);
        }
    }

    function _val(uint256 a0, uint256 a1, uint160 s) internal pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(a0, s, 1 << 96), s, 1 << 96) + a1;
    }

    function _amounts(uint160 s, uint128 liq) internal pure returns (uint256 a0, uint256 a1) {
        // full range: amounts = L / s (token0), L * s (token1), up to the range edges (negligible at s ~ 1)
        a0 = FullMath.mulDiv(liq, 1 << 96, s);
        a1 = FullMath.mulDiv(liq, s, 1 << 96);
    }

    /// Wash `rounds` blocks of `bps` of the pool's liquidity, settle one epoch later. Returns (fee volume F in
    /// token1 terms, the attacker's wealth change, the bond paid out).
    function _attack(uint256 rounds, uint256 bps, uint256 poolLiq) internal returns (int256 gain, uint256 bondPaid) {
        uint256 before = _wealth();
        uint256 bondBefore = vault.bond();
        (uint64 ts,,,,) = vault.start();
        for (uint256 i; i < rounds; ++i) {
            vm.warp(block.timestamp + BLOCK_TIME);
            vm.roll(block.number + 1);
            _wash(poolLiq * bps / 10_000);
        }
        vm.warp(ts + EPOCH);
        vm.roll(block.number + 1);
        vault.settle();
        bondPaid = bondBefore - vault.bond();
        gain = int256(_wealth()) - int256(before);
    }

    // ---------------------------------------------------------------------------------------------------------
    // the bound

    /// FUZZ. Third-party depth >= 2 L_v (what the deposit check enforces), any attacker liquidity, any deposit share,
    /// any wash volume: the attacker never profits. (A tolerance of a few wei per swap covers rounding.)
    /// forge-config: default.fuzz.runs = 1000
    function testFuzz_washNeverProfits(uint256 l3Mult, uint256 laMult, uint256 alphaBps, uint256 rounds, uint256 bps)
        public
    {
        l3Mult = bound(l3Mult, 2, 400); // third-party depth in units of the vault's L_v (5e18)
        laMult = bound(laMult, 0, 4000); // attacker's own depth in units of L_v
        alphaBps = bound(alphaBps, 0, 10_000);
        rounds = bound(rounds, 1, 24);
        bps = bound(bps, 1, 2_000); // each round trip sells up to 20% of the pool's liquidity in token0
        uint256 l3 = l3Mult * NAV_HALF;
        uint256 la = laMult * NAV_HALF;
        _setup(l3, la, alphaBps);
        (int256 gain, uint256 paid) = _attack(rounds, bps, l3 + la);
        emit log_named_int("attacker gain (wei)", gain);
        emit log_named_uint("bond paid (wei)", paid);
        assertLe(gain, int256(rounds * 4 + 1e3), "the wash made money");
    }

    /// The textbook case: a third-party LP as deep as the vault's L_v x 2, an attacker with no LP, owning all
    /// depositor shares, washing 24 blocks: it pays the fees and gets back a bounded share of them from the bond.
    function test_washLosesMoney_concrete() public {
        _setup(10e18, 0, 10_000);
        (int256 gain, uint256 paid) = _attack(24, 1_000, 10e18);
        assertGt(paid, 0, "the bond really paid depositors for the wash");
        assertLt(gain, -int256(1e15), "the attacker must lose a real amount");
        // exact: gain = F*(alpha*L_v - L3)/L3 with alpha*L_v = L3/2  =>  gain = -F/2, and the bond paid F/2.
        assertApproxEqRel(uint256(-gain), paid, 0.02e18, "loss = bond paid (alpha L_v = L3/2)");
    }

    /// A vault IN RANGE earns the wash fees as a real LP (its concentrated liquidity is a multiple of its full-range
    /// equivalent), so the dominant-LP wash that drains an idle vault pays the bond nothing here (v8's
    /// test_attack_inRangeVaultIsNotDrained, for v9's exact par).
    function test_inRangeVaultIsNotDrained() public {
        _setup(12e18, 100e18, 10_000);
        vm.prank(CURATOR);
        vault.rebalance(-120, 120);
        uint256 bondBefore = vault.bond();
        (, uint256 paid) = _attack(24, 500, 112e18);
        assertEq(paid, 0, "the bond paid an in-range vault");
        assertEq(vault.bond(), bondBefore);
        assertFalse(vault.fired());
    }

    // ---------------------------------------------------------------------------------------------------------
    // the check itself

    function test_depositRejectedWhenVaultExceedsDepth() public {
        _lp(THIRD, 9e18); // L_v = 5e18 > 50% of 9e18
        _history();
        vault = new HurdleVaultV9(manager, key, CURATOR, 2000, 200, 50, EPOCH, 0);
        t1.transfer(CURATOR, 2e18 + NAV_HALF);
        t0.transfer(CURATOR, NAV_HALF);
        vm.startPrank(CURATOR);
        t0.approve(address(vault), type(uint256).max);
        t1.approve(address(vault), type(uint256).max);
        vault.postBond(2e18);
        vm.expectRevert(HurdleVaultV9.PoolTooThin.selector);
        vault.firstDeposit(NAV_HALF, NAV_HALF, ALICE);
        vm.stopPrank();
    }

    function test_firstDepositAtTheBoundaryIsAccepted() public {
        _setup(10e18 + 2e9, 0, 0); // L_v ~= 5e18 (less the dead shares): exactly 50% of 10e18 passes
        (uint256 vl, uint256 other) = vault.washBound();
        assertLe(vl * 10_000, other * 5_000, "boundary: accepted");
    }

    function test_laterDepositRejectedWhenDepthThins() public {
        _setup(12e18, 0, 0); // 5e18 <= 6e18 ok
        // third-party liquidity leaves: 12e18 -> 6e18 (vault now 83% of depth)
        vm.startPrank(THIRD);
        modifyLiquidityRouter.modifyLiquidity(
            key, IPoolManager.ModifyLiquidityParams(lo, hi, -int256(6e18), bytes32(uint256(uint160(THIRD)))), ZERO_BYTES
        );
        vm.stopPrank();
        // a newcomer in the deposit window is refused until depth returns
        address bob = address(0xB0B);
        t0.transfer(bob, 2e18);
        t1.transfer(bob, 2e18);
        vm.startPrank(bob);
        t0.approve(address(vault), type(uint256).max);
        t1.approve(address(vault), type(uint256).max);
        vm.expectRevert(HurdleVaultV9.PoolTooThin.selector);
        vault.deposit(1e18, 2e18, 2e18);
        vm.stopPrank();
        // withdrawals are never blocked by the depth check
        vm.prank(ALICE);
        vault.withdraw(1e18);
    }

    function test_ownInRangeLiquidityIsNotCountedAsDepth() public {
        _setup(12e18, 0, 0);
        vm.prank(CURATOR);
        vault.rebalance(-120, 120); // the vault's liquidity is now concentrated and in range
        (uint256 vl, uint256 other) = vault.washBound();
        (,, uint128 own) = vault.position();
        assertGt(own, 0);
        assertEq(other, manager.getLiquidity(key.toId()) - own, "third-party depth excludes the vault's own liquidity");
        assertEq(other, 12e18, "= what THIRD supplied");
        assertGt(vl, 0);
    }

    /// Spot exactly on the vault's lower tick is in range (moving up onto an initialised tick sets tick = tickLower):
    /// the vault's own liquidity is then not third-party depth.
    function test_ownLiquidityAtTheLowerTickIsNotCountedAsDepth() public {
        _setup(12e18, 0, 0);
        vm.prank(CURATOR);
        vault.rebalance(0, 120);
        // down below the range, then up to exactly the sqrt price of tick 0
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(true, -int256(1e30), TickMath.getSqrtPriceAtTick(-100)),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(false, -int256(1e30), TickMath.getSqrtPriceAtTick(0)),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        (, int24 spot,,) = manager.getSlot0(key.toId());
        (int24 lo_,,) = vault.position();
        assertEq(spot, lo_, "scenario: spot is exactly on the lower tick");
        (,, uint128 own) = vault.position();
        assertGt(own, 0);
        (, uint256 other) = vault.washBound();
        assertEq(other, 12e18, "own liquidity excluded when spot == tickLower");
    }

    // ---------------------------------------------------------------------------------------------------------
    // the limit, stated in code (research/exact-par.md section 4)

    /// WHAT THE BOUND DOES NOT COVER: an attacker that supplies the depth the check counts. With L3 = 0 and La = 4 L_v
    /// the check passes, every wash fee is recycled to the attacker's own liquidity, and the bond pays the wash credit
    /// to its depositor shares. This test pins that the residual exists (the bond is the only bound on it).
    function test_limit_attackerSuppliedDepthIsNotDeterred() public {
        _setup(0, 20e18, 10_000);
        (int256 gain, uint256 paid) = _attack(24, 500, 20e18);
        assertGt(paid, 0);
        assertGt(gain, 0, "known residual: self-supplied depth recycles the wash fees");
        assertLe(uint256(gain), paid, "...but never more than the bond paid out");
    }

    // ---------------------------------------------------------------------------------------------------------
    // the limit, measured (research/exact-par.md "Attacker-supplied depth: measured cost")

    /// The attacker's wealth split, valued at the START price (1:1, so token1 terms): wallet + LP position (its actual
    /// token amounts at the current price, fees included), and vault shares. A fixed valuation price keeps a price
    /// that a settlement/firing leaves slightly off from showing up as a phantom gain on the wallet.
    function _parts() internal returns (int256 walletLp, int256 vaultV) {
        uint128 liq = manager.getPositionLiquidity(
            key.toId(),
            Position.calculatePositionKey(
                address(modifyLiquidityRouter), lo, hi, bytes32(uint256(uint160(address(this))))
            )
        );
        if (liq > 0) _collect(address(this));
        (uint160 s,,,) = manager.getSlot0(key.toId());
        uint256 w = _val(t0.balanceOf(address(this)), t1.balanceOf(address(this)), SQRT_PRICE_1_1);
        if (liq > 0) {
            (uint256 a0, uint256 a1) = _amounts(s, liq);
            w += _val(a0, a1, SQRT_PRICE_1_1);
        }
        walletLp = int256(w);
        uint256 sh = vault.balanceOf(address(this));
        if (sh > 0) {
            (uint256 p0, uint256 p1) = vault.previewWithdraw(sh);
            vaultV = int256(_val(p0, p1, SQRT_PRICE_1_1));
        }
    }

    struct Cell {
        uint256 vol; // measured wash input volume
        uint256 paid; // bond paid to depositors
        int256 walletLp; // attacker: swap fees paid, LP fees earned back, price impact (net)
        int256 vaultV; // attacker: par credit received through its vault shares
    }

    /// Attacker supplies ALL the pool's depth (L3 = 0) `laMult` x L_v, owns all vault shares, washes `volNav` x NAV of
    /// volume (20%-of-pool round trips), settles one epoch later.
    function _cell(uint256 laMult, uint256 volNav) internal returns (Cell memory c) {
        uint256 la = laMult * NAV_HALF;
        _setup(0, la, 10_000);
        // the test contract holds ~2^255 of each token: park the excess so wealth sums cannot overflow
        t0.transfer(address(0xDEAD), t0.balanceOf(address(this)) - 1e27);
        t1.transfer(address(0xDEAD), t1.balanceOf(address(this)) - 1e27);
        (int256 w0, int256 v0) = _parts();
        uint256 bondBefore = vault.bond();
        (uint64 ts,,,,) = vault.start();
        uint256 target = volNav * 2 * NAV_HALF; // NAV = 2 * NAV_HALF in token1 terms
        uint256 amt = la / 5; // 20% of the pool's liquidity per leg
        if (amt > target / 2) amt = target / 2;
        uint256 rounds = (target + 2 * amt - 1) / (2 * amt);
        uint256 step = 3000 / rounds;
        if (step == 0) step = 1;
        for (uint256 i; i < rounds; ++i) {
            vm.warp(block.timestamp + step);
            vm.roll(block.number + 1);
            c.vol += _legVol(amt);
        }
        vm.warp(ts + EPOCH);
        vm.roll(block.number + 1);
        vault.settle();
        c.paid = bondBefore - vault.bond();
        (int256 w1, int256 v1) = _parts();
        c.walletLp = w1 - w0;
        c.vaultV = v1 - v0;
    }

    /// One wash round trip; returns its input volume: token0 sold plus token1 paid back (~token1 terms at price 1).
    function _legVol(uint256 amt) internal returns (uint256 vol) {
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        uint256 t0a = t0.balanceOf(address(this));
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(true, -int256(amt), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        uint256 in0 = t0a - t0.balanceOf(address(this));
        uint256 t1a = t1.balanceOf(address(this));
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
        vol = in0 + (t1a - t1.balanceOf(address(this)));
    }

    /// a/b as a percent with 2 decimals, signed.
    function _pct(int256 a, uint256 b) internal pure returns (string memory) {
        uint256 m = uint256(a < 0 ? -a : a) * 10_000 / b; // hundredths of a percent
        return
            string.concat(
                a < 0 ? "-" : "", vm_toString(m / 100), ".", m % 100 < 10 ? "0" : "", vm_toString(m % 100), "%"
            );
    }

    function vm_toString(uint256 x) internal pure returns (string memory) {
        if (x == 0) return "0";
        bytes memory d;
        while (x > 0) {
            d = abi.encodePacked(bytes1(uint8(48 + (x % 10))), d);
            x /= 10;
        }
        return string(d);
    }

    /// MEASURED COST of the attacker-supplied-depth wash (the hole test_limit_attackerSuppliedDepthIsNotDeterred pins).
    /// The attacker is the pool's only LP (La = laMult x L_v; the deposit check needs La >= 2 L_v), owns all depositor
    /// shares, and washes volNav x NAV in 20%-of-pool round trips. For each cell it measures
    ///   net   = attacker's wealth change: swap fees paid + LP fees earned back + price impact (walletLp) + par credit
    ///           received through its vault shares (vaultV),
    ///   paid  = what the bond paid out because of the wash,
    /// and asserts the bound found: the wash costs the attacker nothing beyond rounding (walletLp ~ 0: it is its own
    /// counterparty), net <= paid, and paid <= fee * (L_v / La) * volume (+2%), i.e. at most 0.15% of wash volume when
    /// La = 2 L_v, and never more than the bond.
    function test_measure_attackerSuppliedDepthWashCost() public {
        uint256[3] memory las = [uint256(2), 5, 20];
        uint256[3] memory vols = [uint256(1), 10, 100];
        console.log(
            "La/Lv vol/NAV | measured volume %NAV | bond paid %volume | attacker net %bond | wallet+LP loss %paid"
        );
        for (uint256 i; i < 3; ++i) {
            for (uint256 j; j < 3; ++j) {
                uint256 snap = vm.snapshotState();
                Cell memory c = _cell(las[i], vols[j]);
                int256 net = c.walletLp + c.vaultV;
                uint256 bond0 = 2e18;
                console.log(
                    string.concat(
                        vm_toString(las[i]),
                        "x  ",
                        vm_toString(vols[j]),
                        "x  |  ",
                        _pct(int256(c.vol), 2 * NAV_HALF),
                        " |  ",
                        _pct(int256(c.paid), c.vol),
                        " |  ",
                        _pct(net, bond0),
                        " |  ",
                        _pct(c.walletLp, c.paid == 0 ? 1 : c.paid)
                    )
                );
                // the bond is the cap
                assertLe(c.paid, bond0, "paid more than the bond");
                // the attacker never gets more than the bond paid, and its swap+LP side costs <= 2% of that credit
                assertLe(net, int256(c.paid), "net above the bond payout");
                assertGe(c.walletLp, -int256(c.paid / 50 + 1e12), "wash cost the attacker real money");
                // the payout is at most the fee the wash created, scaled by L_v / La: paid <= 0.3% * (L_v/La) * volume
                assertLe(c.paid * las[i] * 1e6, c.vol * 3000 * 102 / 100 * 1, "paid exceeds the fee bound");
                vm.revertToState(snap);
            }
        }
    }

    /// The check does need La >= 2 L_v: an attacker whose own depth is only 1x L_v cannot even make the first deposit.
    function test_measure_belowTwoXDepthIsRejected() public {
        vm.expectRevert(HurdleVaultV9.PoolTooThin.selector);
        this.setupExternal(0, NAV_HALF, 10_000);
    }

    function setupExternal(uint256 l3, uint256 la, uint256 alphaBps) external {
        _setup(l3, la, alphaBps);
    }

    /// Past ~133x NAV of volume (bond 2e18 / (0.3% x 1/2 x NAV 10e18)) at the minimum 2x depth the wash drains the
    /// whole bond: the attacker's take is capped by it and not by cost.
    function test_measure_longWashDrainsTheBondAndNoMore() public {
        Cell memory c = _cell(2, 200);
        console.log(
            string.concat(
                "2x 200x: paid ", _pct(int256(c.paid), 2e18), " of the bond; net ", _pct(c.walletLp + c.vaultV, 2e18)
            )
        );
        assertLe(c.paid, 2e18, "paid more than the bond");
        assertGt(c.paid, 1.9e18, "a 200x wash at 2x depth drains the bond");
        assertLe(c.walletLp + c.vaultV, int256(c.paid));
    }
}
