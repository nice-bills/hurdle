// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Vm} from "forge-std/Vm.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleOracle} from "../src/HurdleOracle.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {HurdleVaultFactory} from "../src/HurdleVaultFactory.sol";
import {HurdleVaultCode} from "../src/HurdleVaultCode.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {HurdleDynamicFeeHook} from "../src/examples/HurdleDynamicFeeHook.sol";
import {OracleSubclassHook} from "./utils/OracleSubclassHook.sol";
import {HookMiner} from "./utils/HookMiner.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// v7 item 7: HurdleOracle as a composable base hook.
///  - the live HurdleHook and a thin HurdleOracle subclass are indistinguishable swap for swap;
///  - a dynamic-fee hook inherits the oracle, and a vault settles correctly on it;
///  - the factory's constructor allowlist admits exactly the listed hooks.
contract HurdleOracleComposeTest is VaultFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    OracleSubclassHook subHook;
    HurdleDynamicFeeHook dynHook;
    PoolKey keyA; // live HurdleHook (VaultFixture's pool)
    PoolKey keyLive; // live HurdleHook, a pool created at the same moment as keySub (for the swap-for-swap comparison)
    PoolKey keySub; // thin subclass
    PoolKey keyDyn; // dynamic-fee hook

    function _flags() internal pure returns (uint160) {
        return uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
    }

    function _setUpAll() internal {
        // The fixture's own setUp already ran (forge calls it first): pool A exists with HurdleHook.
        keyA = key;
        (, bytes32 s1) = HookMiner.find(address(this), _flags(), type(OracleSubclassHook).creationCode, abi.encode(manager));
        subHook = new OracleSubclassHook{salt: s1}(manager);
        (, bytes32 s2) = HookMiner.find(address(this), _flags(), type(HurdleDynamicFeeHook).creationCode, abi.encode(manager));
        dynHook = new HurdleDynamicFeeHook{salt: s2}(manager);
        keyLive = _mkPool(address(hook), 2500);
        keySub = _mkPool(address(subHook), 2500);
        keyDyn = _mkPool(address(dynHook), LPFeeLibrary.DYNAMIC_FEE_FLAG);
        vm.warp(block.timestamp + 600);
    }

    function _mkPool(address h, uint24 fee) internal returns (PoolKey memory k) {
        (k,) = initPool(currency0, currency1, IHooks(h), fee, SPACING, SQRT_PRICE_1_1);
        modifyLiquidityRouter.modifyLiquidity(k, LIQUIDITY_PARAMS, ZERO_BYTES);
    }

    function _swap(PoolKey memory k, bool zeroForOne, int256 amount) internal {
        swapRouter.swap(
            k,
            IPoolManager.SwapParams(
                zeroForOne, -amount, zeroForOne ? TickMath.MIN_SQRT_PRICE + 1 : TickMath.MAX_SQRT_PRICE - 1
            ),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
    }

    // ---------------------------------------------------------------------
    // 1. the base reproduces the live hook exactly
    // ---------------------------------------------------------------------

    function _assertSameOracle(string memory when_) internal view {
        _sameState();
        PoolId a = keyLive.toId();
        PoolId b = keySub.toId();
        assertEq(hook.referenceTick(a), subHook.referenceTick(b), string.concat("referenceTick ", when_));
        assertEq(hook.twapTick(a), subHook.twapTick(b), string.concat("twapTick ", when_));
        assertEq(hook.consult(a, 600), subHook.consult(b, 600), string.concat("consult600 ", when_));
        assertEq(hook.consult(a, 120), subHook.consult(b, 120), string.concat("consult120 ", when_));
    }

    function _sameState() internal view {
        PoolId a = keyLive.toId();
        PoolId b = keySub.toId();
        (uint256 a0, uint256 a1) = hook.referenceFeeGrowth(a);
        (uint256 b0, uint256 b1) = subHook.referenceFeeGrowth(b);
        assertEq(a0, b0, "fg0");
        assertEq(a1, b1, "fg1");
        (uint32 c1, uint32 l1, int56 t1, uint32 n1) = hook.oracleState(a);
        (uint32 c2, uint32 l2, int56 t2, uint32 n2) = subHook.oracleState(b);
        assertEq(c1, c2, "cardinality");
        assertEq(l1, l2, "lastTimestamp");
        assertEq(t1, t2, "tickCumulative");
        assertEq(n1, n2, "index");
    }

    function test_subclassMatchesLiveHookSwapForSwap() public {
        _setUpAll();
        _assertSameOracle("initial");
        int256[6] memory sizes = [int256(3e18), 90e18, 1e15, 40e18, 7e18, 250e18];
        for (uint256 i; i < sizes.length; ++i) {
            bool zfo = i % 2 == 0;
            _swap(keyLive, zfo, sizes[i]);
            _swap(keySub, zfo, sizes[i]);
            if (i % 3 == 1) {
                // same-block second swap: the oracle must not move
                _swap(keyLive, !zfo, sizes[i] / 3);
                _swap(keySub, !zfo, sizes[i] / 3);
            }
            _assertSameOracle("same block");
            vm.warp(block.timestamp + 45 + i * 70);
            _assertSameOracle("later");
        }
        // more than a full ring of history
        for (uint256 i; i < 40; ++i) {
            vm.warp(block.timestamp + 61);
            _swap(keyLive, i % 2 == 0, 1e18);
            _swap(keySub, i % 2 == 0, 1e18);
        }
        _assertSameOracle("ring wrapped");
    }

    function test_subclassBlocksDonationsLikeTheLiveHook() public {
        _setUpAll();
        vm.expectRevert();
        donateRouter.donate(keyLive, 1e18, 0, ZERO_BYTES);
        vm.expectRevert();
        donateRouter.donate(keySub, 1e18, 0, ZERO_BYTES);
        vm.expectRevert();
        donateRouter.donate(keyDyn, 1e18, 0, ZERO_BYTES);
    }

    // ---------------------------------------------------------------------
    // 2. the dynamic-fee example
    // ---------------------------------------------------------------------

    function _lastSwapFee() internal returns (uint24 fee) {
        Vm.Log[] memory logs = vm.getRecordedLogs();
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].topics[0] == keccak256("Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)")) {
                (,,,,, fee) = abi.decode(logs[i].data, (int128, int128, uint160, uint128, int24, uint24));
            }
        }
    }

    function test_dynamicFeeRisesWithDeviation() public {
        _setUpAll();
        assertEq(dynHook.currentFee(keyDyn), dynHook.BASE_FEE(), "calm pool pays the base fee");
        vm.recordLogs();
        _swap(keyDyn, true, 1e15);
        assertEq(_lastSwapFee(), dynHook.BASE_FEE(), "calm swap fee");

        // push price away from the 10-minute TWAP, one block later
        _swap(keyDyn, true, 300e18);
        vm.warp(block.timestamp + 90);
        uint24 expected = dynHook.currentFee(keyDyn);
        assertGt(expected, dynHook.BASE_FEE(), "deviation did not raise the fee");
        assertLe(expected, dynHook.MAX_FEE());
        vm.recordLogs();
        _swap(keyDyn, false, 1e15);
        assertEq(_lastSwapFee(), expected, "swap did not pay the dynamic fee");
        // a huge deviation is capped
        _swap(keyDyn, true, 1500e18);
        vm.warp(block.timestamp + 90);
        assertLe(dynHook.currentFee(keyDyn), dynHook.MAX_FEE());
    }

    function test_dynamicHookNeedsADynamicFeePool() public {
        _setUpAll();
        vm.expectRevert(); // wrapped by the PoolManager
        initPool(currency0, currency1, IHooks(address(dynHook)), 3000, 120, SQRT_PRICE_1_1);
    }

    function test_dynamicHookOracleBeforeHistory() public {
        _setUpAll();
        // young pool: the fee falls back to the base, never reverting a swap
        PoolKey memory young = PoolKey(currency0, currency1, LPFeeLibrary.DYNAMIC_FEE_FLAG, 10, IHooks(address(dynHook)));
        manager.initialize(young, SQRT_PRICE_1_1);
        assertEq(dynHook.currentFee(young), dynHook.BASE_FEE());
    }

    /// A vault on the dynamic-fee pool settles by the same rules: every settlement is checked.
    function test_vaultSettlesOnDynamicFeePool() public {
        _setUpAll();
        key = keyDyn; // the fixture's helpers (and _newVault) work on `key`
        vault = _newVault(6e18);
        assertEq(address(vault.oracle()), address(dynHook));
        _recenter(vault, 600);
        vm.recordLogs();
        for (uint256 i; i < 30; ++i) _moveTo(i % 2 == 0 ? int24(300) : int24(-300));
        _moveTo(0);
        (uint256 nav, uint256 bench,, uint256 paid) = _settled(vault);
        assertGt(nav, 0);
        assertGt(bench, 0);
        if (nav >= bench) assertEq(paid, 0, "paid while at/above par");
        _checkSettlements(false);
        // and a trend: the chaser trails par, the bond pays, nothing reverts
        vm.recordLogs();
        for (uint256 i = 1; i <= 12; ++i) {
            _moveTo(int24(int256(i) * 100));
            if (i % 3 == 0) _chase(vault, 240);
        }
        vm.warp(block.timestamp + 600);
        vault.settle();
        _checkSettlements(false);
        // the vault's in-kind accounting is unaffected by the fee mode
        uint256 half = vault.balanceOf(ALICE) / 2;
        vm.prank(ALICE);
        vault.withdraw(half);
    }

    // ---------------------------------------------------------------------
    // 3. factory allowlist
    // ---------------------------------------------------------------------

    function test_factoryAllowlistAdmitsOnlyListedHooks() public {
        _setUpAll();
        address[] memory list = new address[](2);
        list[0] = address(hook);
        list[1] = address(dynHook);
        (address k0, address k1) = HurdleVaultCode.deploy();
        HurdleVaultFactory f = new HurdleVaultFactory(manager, list, k0, k1, keccak256(type(HurdleVault).creationCode));
        assertEq(f.hook(), address(hook), "primary hook is the first entry");
        assertTrue(f.isOracleHook(address(hook)));
        assertTrue(f.isOracleHook(address(dynHook)));
        assertFalse(f.isOracleHook(address(subHook)), "unlisted hook allowed");

        vm.startPrank(CURATOR);
        HurdleVault v1 = f.create(keyA, 2000, 200, 50, 600);
        HurdleVault v2 = f.create(keyDyn, 2000, 200, 50, 600);
        assertTrue(f.isVault(address(v1)));
        assertTrue(f.isVault(address(v2)));
        assertEq(address(v2.oracle()), address(dynHook));
        vm.expectRevert(HurdleVaultFactory.WrongHook.selector);
        f.create(keySub, 2000, 200, 50, 600);
        vm.stopPrank();
    }

    function test_factoryNeedsAtLeastOneHook() public {
        (address k0, address k1) = HurdleVaultCode.deploy();
        vm.expectRevert(bytes("HOOKS"));
        new HurdleVaultFactory(manager, new address[](0), k0, k1, keccak256(type(HurdleVault).creationCode));
    }
}
