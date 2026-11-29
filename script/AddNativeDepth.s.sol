// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {PoolModifyLiquidityTest} from "v4-core/src/test/PoolModifyLiquidityTest.sol";

/// Adds full-range liquidity to the v7 native ETH / mUSDC pool (env: PRIVATE_KEY, DEPTH_WEI, the v6 json for addresses).
contract AddNativeDepth is Script {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    function run() external {
        string memory j = vm.readFile(string.concat("script/out/deploy-", vm.toString(block.chainid), ".json"));
        IPoolManager m = IPoolManager(vm.parseJsonAddress(j, ".poolManager"));
        PoolKey memory k = PoolKey(
            Currency.wrap(address(0)), Currency.wrap(vm.parseJsonAddress(j, ".mUSDC")), uint24(vm.parseJsonUint(j, ".fee")), 10,
            IHooks(vm.parseJsonAddress(j, ".hook"))
        );
        PoolModifyLiquidityTest r = PoolModifyLiquidityTest(vm.parseJsonAddress(j, ".liquidityRouter"));
        (uint160 sqrtP,,,) = m.getSlot0(k.toId());
        uint256 wei_ = vm.envUint("DEPTH_WEI");
        uint128 L = uint128(FullMath.mulDiv(wei_, sqrtP, 1 << 96));
        vm.startBroadcast(vm.envUint("PRIVATE_KEY"));
        r.modifyLiquidity{value: wei_ * 11 / 10}(k, IPoolManager.ModifyLiquidityParams(-887270, 887270, int256(uint256(L)), 0), "");
        vm.stopBroadcast();
        console2.log("added L", L);
    }
}
