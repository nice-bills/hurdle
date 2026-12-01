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
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {BackedCurator, BackedCuratorFactory, IBackedVaultFactory} from "../src/BackedCurator.sol";

/// @notice "Back a curator" demo on the live v8 factory (concentration-neutral carry) and the existing mWETH/mUSDC pool (the Patient setup).
///         PHASE=1: BackedCuratorFactory, one backed vault (operator = the deployer), the deployer backs it, the
///                  operator makes the first deposit (shares to the usual depositor address) and rebalances +-950 ticks.
///         PHASE=2: a fresh second backer (key derived from PRIVATE_KEY, funded here with gas and mUSDC) backs it too.
///         Then the keeper settles it like any vault (the BackedCurator creates the vault through the v8 factory, so
///         the worker's indexer already follows it). Env: PRIVATE_KEY only; never logged. Writes script/out/deploy-<chain>-backed-v8.json (the v7 demo stays in -backed.json).
contract DeployBacked is Script {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 constant BACK1 = 100e6; // mUSDC
    uint256 constant BACK2 = 50e6;
    uint256 constant DEPOSIT_WETH = 0.5 ether;

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        uint256 phase = vm.envUint("PHASE");
        string memory chain = vm.toString(block.chainid);
        string memory v6 = vm.readFile(string.concat("script/out/deploy-", chain, ".json"));
        string memory v7 = vm.readFile(string.concat("script/out/deploy-", chain, "-v8.json")); // v8 factory + depositor
        string memory outPath = string.concat("script/out/deploy-", chain, "-backed-v8.json");
        MockERC20 usdc = MockERC20(vm.parseJsonAddress(v6, ".mUSDC"));
        MockERC20 weth = MockERC20(vm.parseJsonAddress(v6, ".mWETH"));
        address me = vm.addr(pk);
        uint256 pk2 = uint256(keccak256(abi.encode(pk, "hurdle-backer-2")));
        if (phase == 1) {
            _phase1(pk, v6, v7, outPath);
        } else {
            string memory j = vm.readFile(outPath);
            BackedCurator b = BackedCurator(payable(vm.parseJsonAddress(j, ".backedCurator")));
            address second = vm.addr(pk2);
            vm.startBroadcast(pk);
            (bool ok,) = second.call{value: 0.0005 ether}("");
            require(ok, "fund gas");
            usdc.mint(second, BACK2);
            vm.stopBroadcast();
            vm.startBroadcast(pk2);
            usdc.approve(address(b), type(uint256).max);
            b.back(BACK2);
            vm.stopBroadcast();
            console2.log("second backer", second);
        }
    }

    function _key(string memory v6) internal view returns (PoolKey memory) {
        return PoolKey({
            currency0: Currency.wrap(vm.parseJsonAddress(v6, ".currency0")),
            currency1: Currency.wrap(vm.parseJsonAddress(v6, ".currency1")),
            fee: uint24(vm.parseJsonUint(v6, ".fee")),
            tickSpacing: 10,
            hooks: IHooks(vm.parseJsonAddress(v6, ".hook"))
        });
    }

    function _phase1(uint256 pk, string memory v6, string memory v7, string memory outPath) internal {
        PoolKey memory key = _key(v6);
        IPoolManager pm = IPoolManager(vm.parseJsonAddress(v6, ".poolManager"));
        MockERC20 usdc = MockERC20(vm.parseJsonAddress(v6, ".mUSDC"));
        MockERC20 weth = MockERC20(vm.parseJsonAddress(v6, ".mWETH"));
        require(Currency.unwrap(key.currency0) == address(weth), "expects currency0 = mWETH");
        address me = vm.addr(pk);
        address depositor = vm.parseJsonAddress(v7, ".depositor");
        address vf = vm.parseJsonAddress(v7, ".factory");
        vm.startBroadcast(pk);
        BackedCuratorFactory f = new BackedCuratorFactory(IBackedVaultFactory(vf));
        BackedCurator b = f.create(key, 2000, 200, 50, 3600, me, 2000, "Hurdle Backing: Backed Patient");
        usdc.mint(me, BACK1 + 4000e6);
        weth.mint(me, DEPOSIT_WETH);
        usdc.approve(address(b), type(uint256).max);
        weth.approve(address(b), type(uint256).max);
        b.back(BACK1);
        _open(b, pm, key, depositor);
        vm.stopBroadcast();
        vm.serializeAddress("backed", "factory", address(f));
        vm.serializeAddress("backed", "backedCurator", address(b));
        vm.serializeAddress("backed", "vault", address(b.vault()));
        vm.serializeUint("backed", "startBlock", block.number);
        vm.writeJson(vm.serializeAddress("backed", "operator", me), outPath);
        console2.log("factory", address(f));
        console2.log("backed", address(b));
        console2.log("vault", address(b.vault()));
    }

    function _open(BackedCurator b, IPoolManager pm, PoolKey memory key, address depositor) internal {
        (uint160 sqrtP, int24 tick,,) = pm.getSlot0(key.toId());
        // a1 matching DEPOSIT_WETH at spot, plus 2% slack (idle until the rebalance)
        uint256 a1 = FullMath.mulDiv(FullMath.mulDiv(DEPOSIT_WETH, sqrtP, 1 << 96), sqrtP, 1 << 96) * 102 / 100;
        b.firstDeposit(DEPOSIT_WETH, a1, depositor);
        int24 mid = (tick / 10) * 10;
        b.rebalance(mid - 950, mid + 950);
    }
}
