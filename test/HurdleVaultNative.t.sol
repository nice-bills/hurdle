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
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency, CurrencyLibrary} from "v4-core/src/types/Currency.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {HurdleVaultFactory} from "../src/HurdleVaultFactory.sol";
import {HurdleVaultCode} from "../src/HurdleVaultCode.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {HookMiner} from "./utils/HookMiner.sol";
import {LiquidityAmounts} from "v4-core/test/utils/LiquidityAmounts.sol";

/// token1 that can call back into a target on transferFrom (a hostile token, or an ERC777-style hook).
contract HookedToken is MockERC20 {
    address public target;
    bytes public data;
    uint256 public value;
    bool public lastOk;
    bytes public lastRet;

    constructor() MockERC20("USD", "USD", 18) {}

    function arm(address t, bytes calldata d, uint256 v) external {
        (target, data, value) = (t, d, v);
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (target != address(0)) {
            address t = target;
            target = address(0);
            (lastOk, lastRet) = t.call{value: value}(data);
        }
        return super.transferFrom(from, to, amount);
    }
}

/// Plays a depositor/holder whose ETH receive hook re-enters the vault.
contract EthAttacker {
    HurdleVault public immutable vault;
    bytes public data;
    uint256 public hits;
    bool public lastOk;
    bytes public lastRet;

    constructor(HurdleVault v) {
        vault = v;
    }

    function arm(bytes calldata d) external {
        data = d;
    }

    function call_(bytes calldata d, uint256 v) external payable {
        (bool ok, bytes memory r) = address(vault).call{value: v}(d);
        require(ok, string(r));
    }

    function approve(HookedToken t) external {
        t.approve(address(vault), type(uint256).max);
    }

    receive() external payable {
        ++hits;
        if (data.length > 0) {
            bytes memory d = data;
            delete data; // re-enter once
            (lastOk, lastRet) = address(vault).call(d);
        }
    }
}

/// Rejects ETH: a payout to it must revert as a whole.
contract EthRefuser {
    function call_(address v, bytes calldata d) external payable {
        (bool ok, bytes memory r) = v.call{value: msg.value}(d);
        require(ok, string(r));
    }

    function approve(MockERC20 t, address v) external {
        t.approve(v, type(uint256).max);
    }

    receive() external payable {
        revert("no eth");
    }
}

/// The vault on a native-ETH pool (currency0 = address(0), token1 = a mock stablecoin), on the same
/// HurdleHook. Prices and sizes mirror the ERC20 fixture (price 1:1, 18 decimals both sides).
contract HurdleVaultNativeTest is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using CurrencyLibrary for Currency;

    int24 constant SPACING = 60;
    address constant CURATOR = address(0xC0);
    address constant ALICE = address(0xA1);
    address constant BOB = address(0xB0B);

    HurdleHook hook;
    HurdleVault vault;
    HookedToken usd;


    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        usd = new HookedToken();
        address[4] memory routers =
            [address(swapRouter), address(modifyLiquidityRouter), address(donateRouter), address(takeRouter)];
        for (uint256 i; i < routers.length; ++i) usd.approve(routers[i], type(uint256).max);
        usd.mint(address(this), 2 ** 255);
        currency0 = CurrencyLibrary.ADDRESS_ZERO;
        currency1 = Currency.wrap(address(usd));

        uint160 flags =
            uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) = HookMiner.find(address(this), flags, type(HurdleHook).creationCode, abi.encode(manager));
        hook = new HurdleHook{salt: salt}(manager);

        LIQUIDITY_PARAMS = IPoolManager.ModifyLiquidityParams(
            TickMath.minUsableTick(SPACING), TickMath.maxUsableTick(SPACING), 2000e18, 0
        );
        (key,) = initPoolAndAddLiquidityETH(currency0, currency1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1, 2100e18);
        vm.warp(block.timestamp + 600);
    }

    // ---------------------------------------------------------------------
    // helpers (mirrors of VaultFixture, with ETH as token0)
    // ---------------------------------------------------------------------

    function _newVault(uint256 bondAmount) internal returns (HurdleVault v) {
        return _newVault(bondAmount, 50, 600);
    }

    function _newVault(uint256 bondAmount, int24 maxDev, uint32 epoch) internal returns (HurdleVault v) {
        v = new HurdleVault(manager, key, CURATOR, 2000, 200, maxDev, epoch);
        _fund(CURATOR, address(v), 0, bondAmount);
        vm.prank(CURATOR);
        v.postBond(bondAmount);
        _fund(CURATOR, address(v), 10e18, 10e18);
        vm.prank(CURATOR);
        v.firstDeposit{value: 10e18}(10e18, 10e18, ALICE);
    }

    /// `a0` ETH (dealt on top of what `who` has) and `a1` token1, approved to `spender`.
    function _fund(address who, address spender, uint256 a0, uint256 a1) internal {
        vm.deal(who, who.balance + a0);
        usd.transfer(who, a1);
        vm.prank(who);
        usd.approve(spender, type(uint256).max);
    }

    function _moveTo(int24 tick) internal {
        uint160 target = TickMath.getSqrtPriceAtTick(tick);
        (uint160 now_,,,) = manager.getSlot0(key.toId());
        if (target != now_) {
            swapRouter.swap{value: 5000e18}(
                key,
                IPoolManager.SwapParams(target < now_, -int256(1e30), target),
                PoolSwapTest.TestSettings(false, false),
                ZERO_BYTES
            );
        }
        vm.warp(block.timestamp + 1800);
    }

    function _currentTick() internal view returns (int24 t) {
        (, t,,) = manager.getSlot0(key.toId());
    }

    function _floorTick() internal view returns (int24 c) {
        int24 t = _currentTick();
        c = (t / SPACING) * SPACING;
        if (t < 0 && t % SPACING != 0) c -= SPACING;
    }

    function _recenter(HurdleVault v, int24 halfWidth) internal {
        int24 c = _floorTick();
        vm.prank(CURATOR);
        v.rebalance(c - halfWidth, c + halfWidth);
    }

    /// A curator who manages well: +-120 ticks, then re-ranged to [-60, +300] ahead of a +3% move (see VaultFixture).
    function _skilledEpoch(HurdleVault v) internal {
        (,, uint128 liq) = v.position();
        if (liq == 0) _recenter(v, 120);
        int24 c = _floorTick();
        vm.prank(CURATOR);
        v.rebalance(c - 60, c + 300);
        for (int24 d = 100; d <= 300; d += 100) _moveTo(c + d);
        for (uint256 i; i < 10; ++i) _moveTo(c + (i % 2 == 0 ? int24(240) : int24(160)));
        _moveTo(c + 300);
    }

    function _chase(HurdleVault v, int24 width) internal {
        (int24 lo, int24 hi, uint128 liq) = v.position();
        (uint160 sp,,,) = manager.getSlot0(key.toId());
        (uint256 a0, uint256 a1) = LiquidityAmounts.getAmountsForLiquidity(
            sp, TickMath.getSqrtPriceAtTick(lo), TickMath.getSqrtPriceAtTick(hi), liq
        );
        a0 += address(v).balance;
        a1 += usd.balanceOf(address(v)) - v.bond();
        uint256 v0 = a0 * uint256(sp) / (1 << 96) * uint256(sp) / (1 << 96);
        int24 c = _floorTick();
        vm.prank(CURATOR);
        if (v0 > a1) v.rebalance(c + SPACING, c + SPACING + width);
        else v.rebalance(c - width, c);
        (,, uint128 newLiq) = v.position();
        assertGt(newLiq, 0, "chaser deployed nothing");
    }

    function _settled(HurdleVault v) internal returns (uint256 nav, uint256 bench, uint256 carry, uint256 paid) {
        vm.recordLogs();
        v.settle();
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IHurdleVault.Settled.selector) {
                (nav, bench, carry, paid,,) =
                    abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
            }
        }
    }

    function _paidTotal() internal returns (uint256 totalPaid, uint256 n) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] != IHurdleVault.Settled.selector) continue;
            (uint256 nav, uint256 bench, uint256 take, uint256 paid,,) =
                abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
            ++n;
            totalPaid += paid;
            if (nav >= bench) assertEq(paid, 0, "paid while at/above par");
            else assertEq(take, 0, "curator paid while below par");
        }
    }

    function _losingEpoch(int24 tick) internal returns (int24) {
        _recenter(vault, 120);
        for (uint256 i; i < 10; ++i) {
            tick += 100;
            _moveTo(tick);
        }
        vm.warp(block.timestamp + 600);
        vault.settle();
        return tick;
    }

    function _benchNow() internal view returns (uint256) {
        (uint64 ts, uint160 s0, uint256 f0, uint256 f1, uint256 n) = vault.start();
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(key.toId());
        uint160 s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        unchecked {
            return vault.benchmark(n, s0, s1, g0 - f0, g1 - f1, block.timestamp - ts);
        }
    }

    /// The carry hurdle max(par, lazy twin), on the live fee growth.
    function _hurdleNow() internal view returns (uint256) {
        (, uint160 s0, uint256 f0, uint256 f1, uint256 n) = vault.start();
        (uint256 g0, uint256 g1) = manager.getFeeGrowthGlobals(key.toId());
        uint160 s1 = TickMath.getSqrtPriceAtTick(hook.twapTick(key.toId()));
        uint256 twin;
        unchecked {
            twin = vault.lazyTwin(n, s0, s1, g0 - f0, g1 - f1);
        }
        uint256 par = _benchNow();
        return twin > par ? twin : par;
    }

    // ---------------------------------------------------------------------
    // construction, factory
    // ---------------------------------------------------------------------

    function test_nativePoolIsAccepted() public {
        vault = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        assertTrue(address(vault.token0()) == address(0));
        assertEq(address(vault.token0()), address(0));
        assertEq(address(vault.token1()), address(usd));
    }

    /// The factory pins only the hook, so it deploys native vaults unchanged.
    function _hooks() internal view returns (address[] memory a) {
        a = new address[](1);
        a[0] = address(hook);
    }

    function test_factoryCreatesNativeVault() public {
        (address k0, address k1) = HurdleVaultCode.deploy();
        assertEq(
            keccak256(bytes.concat(k0.code, k1.code)),
            keccak256(type(HurdleVault).creationCode),
            "code holders != vault creation code"
        );
        HurdleVaultFactory f = new HurdleVaultFactory(manager, _hooks(), k0, k1, keccak256(type(HurdleVault).creationCode));
        assertEq(f.vaultCode0(), k0);
        vm.prank(CURATOR);
        vault = f.create(key, 2000, 200, 50, 600);
        assertTrue(f.isVault(address(vault)));
        assertTrue(address(vault.token0()) == address(0));
        assertEq(vault.curator(), CURATOR);
    }

    function test_nativeHookIsStillTheOracle() public {
        vault = _newVault(1e18);
        assertEq(address(vault.oracle()), address(hook));
        assertEq(vault.nav(), 20e18, "10 ETH + 10 USD at 1:1");
    }

    // ---------------------------------------------------------------------
    // first deposit
    // ---------------------------------------------------------------------

    function test_nativeFirstDepositHoldsEthAndRefundsExcess() public {
        HurdleVault v = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        _fund(CURATOR, address(v), 0, 1e18);
        vm.prank(CURATOR);
        v.postBond(1e18);
        _fund(CURATOR, address(v), 15e18, 10e18);
        uint256 before_ = CURATOR.balance;
        vm.prank(CURATOR);
        v.firstDeposit{value: 15e18}(10e18, 10e18, ALICE);
        assertEq(address(v).balance, 10e18, "vault holds exactly amount0");
        assertEq(CURATOR.balance, before_ - 10e18, "excess 5 ETH not refunded");
        assertEq(v.balanceOf(ALICE), 20e18 - 1000);
        // NAV did not count the refunded excess.
        assertEq(v.nav(), 20e18);
    }

    function test_nativeFirstDepositNeedsEnoughEth() public {
        HurdleVault v = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        _fund(CURATOR, address(v), 0, 1e18);
        vm.prank(CURATOR);
        v.postBond(1e18);
        _fund(CURATOR, address(v), 10e18, 10e18);
        vm.prank(CURATOR);
        vm.expectRevert(HurdleVault.EthMismatch.selector);
        v.firstDeposit{value: 10e18 - 1}(10e18, 10e18, ALICE);
        // Not the curator: still NotCurator, no ETH accepted.
        vm.deal(ALICE, 1e18);
        vm.prank(ALICE);
        vm.expectRevert(IHurdleVault.NotCurator.selector);
        v.firstDeposit{value: 1e18}(1e18, 1e18, ALICE);
    }

    /// The vault takes no stray ETH: only the PoolManager can send it some.
    function test_nativeVaultRejectsStrayEth() public {
        vault = _newVault(1e18);
        vm.deal(address(this), 1e18);
        (bool ok,) = address(vault).call{value: 1}("");
        assertFalse(ok);
    }

    // ---------------------------------------------------------------------
    // in-kind deposit, withdraw
    // ---------------------------------------------------------------------

    function test_nativeDepositRefundsExcessAndRoundTrips() public {
        vault = _newVault(1e18);
        _recenter(vault, 120); // position + idle
        _moveTo(60);
        _fund(BOB, address(vault), 30e18, 10e18);
        uint256 shares = vault.balanceOf(ALICE) / 3;
        uint256 navPerShare = vault.nav() * 1e18 / vault.totalSupply();
        uint256 vaultEth = address(vault).balance;
        uint256 bobEth = BOB.balance;
        vm.startPrank(BOB);
        (uint256 in0, uint256 in1) = vault.deposit{value: 30e18}(shares, 30e18, 10e18);
        assertGt(in0, 0);
        assertLt(in0, 30e18);
        assertEq(BOB.balance, bobEth - in0, "excess ETH not refunded");
        (uint256 out0, uint256 out1) = vault.withdraw(shares);
        vm.stopPrank();
        assertLe(out0, in0, "round trip gained ETH");
        assertLe(out1, in1, "round trip gained token1");
        assertApproxEqAbs(out0, in0, 3);
        assertApproxEqAbs(out1, in1, 3);
        assertEq(BOB.balance, bobEth - in0 + out0, "withdraw did not pay the ETH out");
        assertGe(vault.nav() * 1e18 / vault.totalSupply(), navPerShare, "incumbents diluted");
        // Idle ETH never ends below the start, aside from the position's own flows.
        assertApproxEqAbs(address(vault).balance, vaultEth, 10);
    }

    function test_nativeDepositWithTooLittleEthReverts() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        _moveTo(60);
        _fund(BOB, address(vault), 30e18, 10e18);
        uint256 shares = vault.balanceOf(ALICE) / 3;
        (uint256 q0,) = vault.previewDeposit(shares);
        vm.prank(BOB);
        vm.expectRevert(); // the position's share cannot be paid: the vault never spends its own ETH on it
        vault.deposit{value: q0 / 2}(shares, 30e18, 10e18); // max0 would pass; the ETH sent does not cover it
        vm.prank(BOB);
        vm.expectRevert(HurdleVault.Slippage.selector);
        vault.deposit{value: 30e18}(shares, q0 / 2, 10e18);
    }

    /// A fully idle (never rebalanced) vault: ETH is pro rata and the whole deposit is the idle part.
    function test_nativeIdleDepositAndWithdraw() public {
        vault = _newVault(1e18);
        _fund(BOB, address(vault), 6e18, 6e18);
        uint256 shares = vault.balanceOf(ALICE) / 2;
        vm.prank(BOB);
        vm.expectRevert(HurdleVault.EthMismatch.selector);
        vault.deposit{value: 5e18 - 2000}(shares, 6e18, 6e18); // ETH sent short of the ~5 ETH owed
        vm.prank(BOB);
        (uint256 in0, uint256 in1) = vault.deposit{value: 6e18}(shares, 6e18, 6e18);
        assertApproxEqAbs(in0, 5e18, 1000);
        assertApproxEqAbs(in1, 5e18, 1000);
        assertEq(address(vault).balance, 10e18 + in0);
        vm.prank(BOB);
        (uint256 out0,) = vault.withdraw(shares);
        assertEq(BOB.balance, 6e18 - in0 + out0);
        assertEq(address(vault).balance, 10e18 + in0 - out0);
    }

    /// A holder that cannot receive ETH reverts its own withdrawal whole (burn undone); nobody else is affected.
    function test_nativeWithdrawToRefusingContractRevertsWhole() public {
        EthRefuser r = new EthRefuser();
        vault = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        _fund(CURATOR, address(vault), 0, 1e18);
        vm.prank(CURATOR);
        vault.postBond(1e18);
        _fund(CURATOR, address(vault), 10e18, 10e18);
        vm.prank(CURATOR);
        vault.firstDeposit{value: 10e18}(10e18, 10e18, address(r));
        uint256 sh = vault.balanceOf(address(r));
        assertGt(sh, 0);
        vm.prank(address(r));
        vm.expectRevert(HurdleVault.EthTransferFailed.selector);
        vault.withdraw(sh);
        assertEq(vault.balanceOf(address(r)), sh, "burn not undone");
        assertEq(address(vault).balance, 10e18);
    }

    function test_nativeWithdrawNeverBlockedByOracleRevert() public {
        vault = _newVault(1e18);
        _recenter(vault, 600);
        _moveTo(30);
        vm.warp(block.timestamp + 5 hours); // twap stale-proof: just ensure a plain withdraw pays ETH
        uint256 before_ = ALICE.balance;
        uint256 s = vault.balanceOf(ALICE) / 2;
        vm.prank(ALICE);
        (uint256 a0, uint256 a1) = vault.withdraw(s);
        assertGt(a0, 0);
        assertGt(a1, 0);
        assertEq(ALICE.balance, before_ + a0);
    }

    /// Mid-epoch exit ahead of par pays its share of carry, all in shares: ETH math unaffected.
    function test_nativeMidEpochWithdrawPaysCarry() public {
        vault = _newVault(1e18, 50, 1 days);
        _fund(BOB, address(vault), 11e18, 11e18);
        uint256 aliceShares = vault.balanceOf(ALICE);
        vm.prank(BOB);
        vault.deposit{value: 11e18}(aliceShares, 11e18, 11e18);
        _skilledEpoch(vault);
        vm.prank(ALICE);
        vault.withdraw(1);
        uint256 navNow = vault.nav();
        uint256 benchNow = _hurdleNow();
        assertGt(navNow, benchNow, "curator should be ahead of its hurdle mid-epoch");
        uint256 t = vault.totalSupply();
        uint256 shares = vault.balanceOf(BOB);
        uint256 take = (navNow - benchNow) * shares / t * 2000 / 10_000;
        vm.prank(BOB);
        vault.withdraw(shares);
        assertApproxEqRel(vault.balanceOf(CURATOR) * navNow / t, take, 1e14);
    }

    // ---------------------------------------------------------------------
    // rebalance, settle, bond
    // ---------------------------------------------------------------------

    /// The unlock/settle/take flow with native: liquidity goes in with settle{value}, fees and the swap come out by take.
    function test_nativeRebalanceDeploysEthAndStaysSolvent() public {
        vault = _newVault(1e18);
        uint256 supplyBefore = vault.nav();
        _recenter(vault, 120);
        (,, uint128 liq) = vault.position();
        assertGt(liq, 0);
        assertApproxEqRel(vault.nav(), supplyBefore, 1e15);
        // The manager holds the ETH now; the vault keeps only dust.
        assertLt(address(vault).balance * 100, 10e18, "ETH left idle after rebalance");
        _moveTo(1000);
        _chase(vault, 240);
        (,, uint128 liq2) = vault.position();
        assertGt(liq2, 0);
        // And fully back out through withdraw: ALICE gets ETH and token1 pro rata, vault empties of ETH.
        uint256 all = vault.balanceOf(ALICE);
        vm.prank(ALICE);
        (uint256 a0, uint256 a1) = vault.withdraw(all);
        assertEq(ALICE.balance, a0);
        assertGt(a0 + a1, 18e18);
    }

    /// Patient: tight range in a choppy, flat market beats par and earns carry (fees come in as ETH).
    function test_nativeSettleBeatsPar() public {
        vault = _newVault(1e18);
        _skilledEpoch(vault);
        uint256 hurdle = _hurdleNow();
        (uint256 nav, uint256 bench, uint256 carry, uint256 paid) = _settled(vault);
        assertEq(paid, 0);
        assertGt(nav, bench, "curator should beat par");
        assertGt(hurdle, bench, "the lazy twin sits above par: carry is paid on the excess over it");
        assertGt(nav, hurdle, "curator should beat its lazy twin");
        assertApproxEqAbs(carry, (nav - hurdle) * 2000 / 10_000, 1);
        uint256 curatorValue = vault.balanceOf(CURATOR) * nav / vault.totalSupply();
        uint256 settlerValue = vault.balanceOf(address(this)) * nav / vault.totalSupply();
        assertApproxEqRel(curatorValue + settlerValue, carry, 1e12);
    }

    /// Chaser: narrow range on a trend trails par; the token1 bond pays depositors (ETH vault, USD bond).
    function test_nativeSettleMissPaysFromBond() public {
        vault = _newVault(6e18);
        uint256 bond0 = vault.bond();
        vm.recordLogs();
        _recenter(vault, 120);
        for (uint256 i = 1; i <= 30; ++i) {
            _moveTo(int24(int256(i) * 100));
            if (i % 3 == 0) _chase(vault, 240);
        }
        vm.warp(block.timestamp + 600);
        vault.settle();
        (uint256 totalPaid, uint256 n) = _paidTotal();
        assertGt(n, 5);
        assertGt(totalPaid, 0, "chaser should trail par");
        assertEq(bond0 - vault.bond(), totalPaid, "bond pays exactly the shortfalls");
        assertFalse(vault.fired());
    }

    /// Bond: posted and paid in token1 even when token0 is ETH (v4 sorts address(0) first, so token1 is never native).
    function test_nativeBondPostAndPayout() public {
        vault = _newVault(1e18);
        _fund(CURATOR, address(vault), 0, 2e18);
        vm.prank(CURATOR);
        vault.postBond(2e18);
        assertEq(vault.bond(), 3e18);
        assertEq(usd.balanceOf(address(vault)), 10e18 + 3e18);
        // ETH is not a bond asset: postBond is not payable.
        vm.deal(CURATOR, 1e18);
        vm.prank(CURATOR);
        (bool ok,) = address(vault).call{value: 1}(abi.encodeCall(vault.postBond, (1)));
        assertFalse(ok, "postBond must not accept ETH");
    }

    /// Fire and park: a losing curator on a native pool is fired and parked 50/50 full range, then tracks par.
    function test_nativeFireAndPark() public {
        vault = _newVault(0.6e18);
        int24 tick;
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) tick = _losingEpoch(tick);
        assertTrue(vault.fired(), "never fired");
        _moveTo(tick);
        try vault.rebalance(0, 0) {} catch {} // finish the park if the fire-time park hit its bound
        (int24 lo, int24 hi, uint128 liq) = vault.position();
        assertEq(lo, TickMath.minUsableTick(SPACING));
        assertEq(hi, TickMath.maxUsableTick(SPACING));
        assertGt(liq, 0);
        vm.prank(CURATOR);
        vm.expectRevert(IHurdleVault.CuratorFired.selector);
        vault.postBond(1);
    }

    function test_nativeFiredVaultReclaimsBond() public {
        vault = _newVault(0.6e18);
        int24 tick;
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) tick = _losingEpoch(tick);
        assertTrue(vault.fired());
        for (uint256 i; i < 20; ++i) {
            _moveTo(tick);
            try vault.rebalance(0, 0) {}
            catch {
                break;
            }
        }
        vm.warp(block.timestamp + 2 days);
        uint256 b = vault.bond();
        uint256 cur0 = usd.balanceOf(CURATOR);
        vm.prank(CURATOR);
        vault.reclaimBond();
        assertEq(usd.balanceOf(CURATOR) - cur0, b);
        assertEq(vault.bond(), 0);
    }

    // ---------------------------------------------------------------------
    // reentrancy
    // ---------------------------------------------------------------------

    /// A recipient that re-enters withdraw from its ETH receive hook can only withdraw its own remaining
    /// shares: the vault is already consistent when the ETH goes out, and ALICE is unaffected.
    function test_nativeReentrantWithdrawCannotOverdraw() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        EthAttacker atk = new EthAttacker(vault);
        _fund(address(atk), address(vault), 30e18, 12e18);
        usd.transfer(address(atk), 10e18);
        atk.approve(usd);
        // Join in kind within the deposit window.
        uint256 shares = vault.balanceOf(ALICE) / 2;
        atk.call_{value: 30e18}(abi.encodeCall(vault.deposit, (shares, 30e18, 12e18)), 30e18);
        assertEq(vault.balanceOf(address(atk)), shares);

        uint256 aliceValue = vault.balanceOf(ALICE) * vault.nav() / vault.totalSupply();
        // On receiving the first payout, try to withdraw the same shares again.
        atk.arm(abi.encodeCall(vault.withdraw, (shares)));
        uint256 ethBefore = address(atk).balance;
        atk.call_(abi.encodeCall(vault.withdraw, (shares / 2)), 0);
        assertEq(atk.hits(), 2, "hook ran for both payouts");
        // The nested withdraw asked for `shares` but only shares - shares/2 remained: reverts, and was caught.
        assertFalse(atk.lastOk(), "reentrant overdraw must fail");
        assertEq(vault.balanceOf(address(atk)), shares - shares / 2);
        assertGt(address(atk).balance, ethBefore);
        // ALICE is whole: her shares are worth what they were.
        assertApproxEqRel(vault.balanceOf(ALICE) * vault.nav() / vault.totalSupply(), aliceValue, 1e12);
    }

    /// The single guard also covers the payout: a withdraw re-entered from the ETH payout hook reverts Reentrant, and a
    /// second, sequential withdraw of the remainder is then an ordinary consistent exit.
    function test_nativeReentrantWithdrawIsConsistent() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        EthAttacker atk = new EthAttacker(vault);
        _fund(address(atk), address(vault), 30e18, 12e18);
        usd.transfer(address(atk), 10e18);
        atk.approve(usd);
        uint256 shares = vault.balanceOf(ALICE) / 2;
        atk.call_{value: 30e18}(abi.encodeCall(vault.deposit, (shares, 30e18, 12e18)), 30e18);
        uint256 navPerShare = vault.nav() * 1e18 / vault.totalSupply();
        atk.arm(abi.encodeCall(vault.withdraw, (shares - shares / 2)));
        atk.call_(abi.encodeCall(vault.withdraw, (shares / 2)), 0);
        assertFalse(atk.lastOk(), "nested withdraw must hit the guard");
        assertEq(bytes4(atk.lastRet()), HurdleVault.Reentrant.selector);
        assertEq(vault.balanceOf(address(atk)), shares - shares / 2);
        atk.call_(abi.encodeCall(vault.withdraw, (shares - shares / 2)), 0);
        assertEq(vault.balanceOf(address(atk)), 0);
        assertGe(vault.nav() * 1e18 / vault.totalSupply() + 1e6, navPerShare, "remaining holders diluted");
    }

    /// The refund of a deposit's excess ETH calls the depositor back under the guard: a nested deposit reverts.
    function test_nativeReentrantDepositFromRefund() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        EthAttacker atk = new EthAttacker(vault);
        _fund(address(atk), address(vault), 60e18, 30e18);
        usd.transfer(address(atk), 20e18);
        atk.approve(usd);
        uint256 shares = vault.balanceOf(ALICE) / 4;
        // On the refund, deposit again with a tiny value: needs ETH it did not send, so it reverts.
        atk.arm(abi.encodeCall(vault.deposit, (shares, 60e18, 30e18)));
        atk.call_{value: 30e18}(abi.encodeCall(vault.deposit, (shares, 30e18, 30e18)), 30e18);
        assertEq(atk.hits(), 1);
        assertFalse(atk.lastOk(), "refund-time reentry with no ETH must fail");
        assertEq(vault.balanceOf(address(atk)), shares);
    }

    /// A hostile token1 re-entering during deposit's transferFrom hits the lock.
    function test_nativeLockBlocksReentryDuringDeposit() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        _fund(BOB, address(vault), 30e18, 12e18);
        uint256 shares = vault.balanceOf(ALICE) / 4;
        usd.arm(address(vault), abi.encodeCall(vault.deposit, (shares, 30e18, 12e18)), 5e18);
        vm.deal(address(usd), 5e18);
        vm.prank(BOB);
        vault.deposit{value: 30e18}(shares, 30e18, 12e18);
        assertFalse(usd.lastOk(), "reentry must fail");
        assertEq(bytes4(usd.lastRet()), HurdleVault.Reentrant.selector);
        assertEq(vault.balanceOf(BOB), shares);
    }

    /// The one guard covers every state-changing entry point: from a hostile token's transferFrom inside a deposit
    /// (the audit's H1/M1 vector), deposit, withdraw, transfer and transferFrom all revert Reentrant.
    function test_guardCoversEveryEntryPointDuringDeposit() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        uint256 shares = vault.balanceOf(ALICE) / 4;
        vm.prank(ALICE);
        vault.approve(address(usd), type(uint256).max); // so transferFrom reaches the guard
        bytes[4] memory calls = [
            abi.encodeCall(vault.deposit, (shares, 30e18, 12e18)),
            abi.encodeCall(vault.withdraw, (1)),
            abi.encodeCall(vault.transfer, (ALICE, 1)),
            abi.encodeCall(vault.transferFrom, (ALICE, BOB, 1))
        ];
        for (uint256 i; i < calls.length; ++i) {
            _fund(BOB, address(vault), 30e18, 12e18);
            uint256 supply = vault.totalSupply();
            usd.arm(address(vault), calls[i], 0);
            vm.prank(BOB);
            vault.deposit{value: 30e18}(shares, 30e18, 12e18);
            assertFalse(usd.lastOk(), "reentry must fail");
            assertEq(bytes4(usd.lastRet()), HurdleVault.Reentrant.selector);
            assertApproxEqAbs(vault.totalSupply(), supply + shares, 1e6, "supply is the sum of real mints"); // (+ dust of a carry settle)
            vm.warp(block.timestamp + 1);
            vm.roll(block.number + 1);
        }
    }

    /// While a deposit is in flight its msg.value is not part of NAV (a settle inside it sees only vault holdings).
    function test_nativeDepositEthNotCountedInNav() public {
        vault = _newVault(1e18);
        _recenter(vault, 600);
        vm.warp(block.timestamp + 600); // epoch over: deposit settles first, with ETH already in the balance
        _fund(BOB, address(vault), 30e18, 12e18);
        uint256 shares = vault.balanceOf(ALICE) / 4;
        uint256 navBefore = vault.nav();
        vm.recordLogs();
        vm.prank(BOB);
        vault.deposit{value: 30e18}(shares, 30e18, 12e18);
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == IHurdleVault.Settled.selector) {
                (uint256 nav,,,,,) = abi.decode(logs[i].data, (uint256, uint256, uint256, uint256, uint256, uint160));
                assertApproxEqRel(nav, navBefore, 1e15, "in-flight msg.value leaked into settlement NAV");
            }
        }
    }
}
