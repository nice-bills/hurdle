// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {HurdleVaultFactory} from "../src/HurdleVaultFactory.sol";
import {HurdleVaultCode} from "../src/HurdleVaultCode.sol";

/// @notice v7 deploy next to the live v6 (same hook, same mocks). Reads script/out/deploy-<chainid>.json (v6).
///         PHASE=1: data contracts, v7 factory (allowlist [v6 hook]), a NATIVE ETH/mUSDC pool on the v6 hook with
///                  seed liquidity, and the ERC20 (mWETH/mUSDC) Patient + Chaser vaults on the existing v6 pool.
///         PHASE=2 (>= 10 min after phase 1): the native-ETH Patient + Chaser vaults (post bond, first deposit, rebalance).
///         Writes script/out/deploy-<chainid>-v7.json. Env: PRIVATE_KEY (the curator), NATIVE_LIQ_WEI, NATIVE_DEPOSIT_WEI.
contract DeployV7 is Script {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    int24 constant TICK_SPACING = 10;
    uint16 constant CARRY_BPS = 2000;
    uint16 constant MIN_BOND_BPS = 200;
    int24 constant MAX_TICK_DEVIATION = 50;
    uint32 constant EPOCH = 3600;
    uint16 constant BOND_BPS = 1000; // 10% of the deposit, like v6 Patient and Chaser

    struct Ctx {
        IPoolManager manager;
        HurdleHook hook;
        MockERC20 usdc;
        MockERC20 weth;
        PoolModifyLiquidityTest router;
        PoolKey erc20Key;
        PoolKey nativeKey;
        HurdleVaultFactory factory;
        address k0;
        address k1;
        address depositor;
        address[4] vaults; // erc20 patient, erc20 chaser, native patient, native chaser
        uint256 factoryBlock;
        uint256 nativeInitAt;
        string v6json;
        string outPath;
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        uint256 phase = vm.envUint("PHASE");
        Ctx memory c = _load(pk);
        vm.startBroadcast(pk);
        if (phase == 1) _phase1(c, pk);
        else _phase2(c, pk);
        vm.stopBroadcast();
        _write(c);
    }

    function _load(uint256 pk) internal view returns (Ctx memory c) {
        string memory chain = vm.toString(block.chainid);
        c.v6json = vm.readFile(string.concat("script/out/deploy-", chain, ".json"));
        c.manager = IPoolManager(vm.parseJsonAddress(c.v6json, ".poolManager"));
        c.hook = HurdleHook(vm.parseJsonAddress(c.v6json, ".hook"));
        c.usdc = MockERC20(vm.parseJsonAddress(c.v6json, ".mUSDC"));
        c.weth = MockERC20(vm.parseJsonAddress(c.v6json, ".mWETH"));
        c.router = PoolModifyLiquidityTest(vm.parseJsonAddress(c.v6json, ".liquidityRouter"));
        c.erc20Key = PoolKey({
            currency0: Currency.wrap(vm.parseJsonAddress(c.v6json, ".currency0")),
            currency1: Currency.wrap(vm.parseJsonAddress(c.v6json, ".currency1")),
            fee: uint24(vm.parseJsonUint(c.v6json, ".fee")),
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(c.hook))
        });
        c.nativeKey = PoolKey({
            currency0: Currency.wrap(address(0)),
            currency1: Currency.wrap(address(c.usdc)),
            fee: c.erc20Key.fee,
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(c.hook))
        });
        c.depositor = vm.addr(uint256(keccak256(abi.encode(pk, "hurdle-depositor"))));
        c.outPath = string.concat("script/out/deploy-", chain, "-v7", vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) ? "" : "-dryrun", ".json");
        if (vm.envUint("PHASE") == 2) {
            string memory j = vm.readFile(string.concat("script/out/deploy-", chain, "-v7.json"));
            c.factory = HurdleVaultFactory(vm.parseJsonAddress(j, ".factory"));
            c.k0 = vm.parseJsonAddress(j, ".vaultCode0");
            c.k1 = vm.parseJsonAddress(j, ".vaultCode1");
            c.factoryBlock = vm.parseJsonUint(j, ".factoryStartBlock");
            c.nativeInitAt = vm.parseJsonUint(j, ".nativePoolInitializedAt");
            c.vaults[0] = vm.parseJsonAddress(j, ".erc20PatientVault");
            c.vaults[1] = vm.parseJsonAddress(j, ".erc20ChaserVault");
        }
    }

    function _phase1(Ctx memory c, uint256 pk) internal {
        (c.k0, c.k1) = HurdleVaultCode.deploy();
        address[] memory hooks = new address[](1);
        hooks[0] = address(c.hook);
        c.factory = new HurdleVaultFactory(c.manager, hooks, c.k0, c.k1, keccak256(type(HurdleVault).creationCode));
        c.factoryBlock = block.number;

        // Native ETH / mUSDC pool at the v6 pool's current price (ETH is 18 decimals like mWETH, so the raw price matches).
        (uint160 sqrtP,,,) = c.manager.getSlot0(c.erc20Key.toId());
        c.manager.initialize(c.nativeKey, sqrtP);
        c.nativeInitAt = block.timestamp;
        uint256 liqWei = vm.envOr("NATIVE_LIQ_WEI", uint256(0.0005 ether));
        // full range: amount0 ~ L / sqrtP  =>  L = amount0 * sqrtP / 2^96
        uint128 L = uint128(FullMath.mulDiv(liqWei, sqrtP, 1 << 96));
        c.usdc.approve(address(c.router), type(uint256).max);
        c.router.modifyLiquidity{value: liqWei * 11 / 10}(
            c.nativeKey,
            IPoolManager.ModifyLiquidityParams({tickLower: -887270, tickUpper: 887270, liquidityDelta: int256(uint256(L)), salt: 0}),
            ""
        );

        // ERC20 vaults on the existing v6 pool (already > 10 min old).
        int24 tick = _tick(c, c.erc20Key);
        c.vaults[0] = _vault(c, c.erc20Key, vm.addr(pk), 950, 1 ether, tick, false);
        c.vaults[1] = _vault(c, c.erc20Key, vm.addr(pk), 200, 1 ether, tick, false);
    }

    function _phase2(Ctx memory c, uint256 pk) internal {
        try c.hook.twapTick(c.nativeKey.toId()) returns (int24) {}
        catch {
            revert("DeployV7: native pool has < 10 min of history; wait and rerun PHASE=2");
        }
        int24 tick = _tick(c, c.nativeKey);
        uint256 dep = vm.envOr("NATIVE_DEPOSIT_WEI", uint256(0.0004 ether));
        c.vaults[2] = _vault(c, c.nativeKey, vm.addr(pk), 950, dep, tick, true);
        c.vaults[3] = _vault(c, c.nativeKey, vm.addr(pk), 200, dep, tick, true);
    }

    function _tick(Ctx memory c, PoolKey memory k) internal view returns (int24 t) {
        (, t,,) = c.manager.getSlot0(k.toId());
    }

    /// amount0 (token0 or ETH) and the matching amount1 at spot; bond is BOND_BPS of the deposit's token1 value.
    function _vault(Ctx memory c, PoolKey memory k, address curator, int24 half, uint256 a0, int24 tick, bool native)
        internal
        returns (address)
    {
        HurdleVault v = c.factory.create(k, CARRY_BPS, MIN_BOND_BPS, MAX_TICK_DEVIATION, EPOCH);
        require(v.curator() == curator, "factory curator");
        uint256 a1 = _a1(c, k, a0);
        c.usdc.approve(address(v), type(uint256).max);
        if (!native) c.weth.approve(address(v), type(uint256).max);
        v.postBond(a1 * BOND_BPS / 10_000);
        _first(v, c.depositor, a0, a1, native);
        int24 mid = (tick / TICK_SPACING) * TICK_SPACING;
        v.rebalance(mid - half, mid + half);
        return address(v);
    }

    /// token1 matching a0 at spot (price = sqrtP^2 / 2^192) plus 2% slack: the surplus is idle until the rebalance.
    function _a1(Ctx memory c, PoolKey memory k, uint256 a0) internal view returns (uint256) {
        (uint160 sqrtP,,,) = c.manager.getSlot0(k.toId());
        return FullMath.mulDiv(FullMath.mulDiv(a0, sqrtP, 1 << 96), sqrtP, 1 << 96) * 102 / 100;
    }

    function _first(HurdleVault v, address to, uint256 a0, uint256 a1, bool native) internal {
        v.firstDeposit{value: native ? a0 : 0}(a0, a1, to);
    }

    function _write(Ctx memory c) internal {
        string memory o = "v7";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "hook", address(c.hook));
        vm.serializeAddress(o, "factory", address(c.factory));
        vm.serializeAddress(o, "vaultCode0", c.k0);
        vm.serializeAddress(o, "vaultCode1", c.k1);
        vm.serializeUint(o, "factoryStartBlock", c.factoryBlock);
        vm.serializeUint(o, "nativePoolInitializedAt", c.nativeInitAt);
        vm.serializeBytes32(o, "nativePoolId", PoolId.unwrap(c.nativeKey.toId()));
        vm.serializeAddress(o, "depositor", c.depositor);
        vm.serializeAddress(o, "erc20PatientVault", c.vaults[0]);
        vm.serializeAddress(o, "erc20ChaserVault", c.vaults[1]);
        vm.serializeAddress(o, "nativePatientVault", c.vaults[2]);
        string memory json = vm.serializeAddress(o, "nativeChaserVault", c.vaults[3]);
        vm.writeJson(json, c.outPath);
        console2.log("factory", address(c.factory));
        console2.log("wrote", c.outPath);
    }
}
