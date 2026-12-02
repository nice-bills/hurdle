// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {HurdleVaultV10} from "../src/v10/HurdleVaultV10.sol";
import {HurdleVaultFactoryV10} from "../src/v10/HurdleVaultFactoryV10.sol";
import {HurdleVaultCodeV10} from "../src/v10/HurdleVaultCodeV10.sol";
import {BackedCuratorV10, BackedCuratorFactoryV10, IBackedVaultFactoryV10} from "../src/v10/BackedCuratorV10.sol";
import {ParHistoryV10} from "../src/v10/ParHistoryV10.sol";

/// @notice v10 deploy next to the live v6/v7/v8 (same hook, same mocks, same mWETH/mUSDC pool): the v10 vault code
///         (exact par, wash bound, floor premium), HurdleVaultFactoryV10, BackedCuratorFactoryV10 on top of it, ParHistoryV10
///         (exact par oracle) and one demo backed vault with a 2% floor premium and a first backer.
///         Build with FOUNDRY_PROFILE=deploy (IR pipeline: the vault is 24.3 KB there, over 25 KB with the default one).
///         PHASE=1: everything above, the operator (deployer) backs 100 mUSDC, makes the first deposit and rebalances.
///         PHASE=2: a fresh second backer (key derived from PRIVATE_KEY) backs 50 mUSDC.
///         Env: PRIVATE_KEY (never logged), PHASE. Writes script/out/deploy-<chain>-v10.json.
contract DeployV10 is Script {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint256 constant BACK1 = 100e6; // mUSDC
    uint256 constant BACK2 = 50e6;
    uint256 constant DEPOSIT_WETH = 0.5 ether;
    uint16 constant PREMIUM_BPS = 200; // 2%/yr, the app default (research/floor-premium.md)

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        string memory chain = vm.toString(block.chainid);
        string memory v6 = vm.readFile(string.concat("script/out/deploy-", chain, ".json"));
        string memory outPath = string.concat(
            "script/out/deploy-", chain, "-v10", vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) ? "" : "-dryrun", ".json"
        );
        if (vm.envOr("PHASE", uint256(1)) == 1) {
            _phase1(pk, v6, outPath);
        } else {
            string memory j = vm.readFile(outPath);
            BackedCuratorV10 b = BackedCuratorV10(payable(vm.parseJsonAddress(j, ".backedCurator")));
            MockERC20 usdc = MockERC20(vm.parseJsonAddress(v6, ".mUSDC"));
            uint256 pk2 = uint256(keccak256(abi.encode(pk, "hurdle-backer-2")));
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

    struct Out {
        address code0;
        address code1;
        HurdleVaultFactoryV10 factory;
        BackedCuratorFactoryV10 bf;
        ParHistoryV10 par;
        BackedCuratorV10 b;
        uint256 block_;
    }

    function _phase1(uint256 pk, string memory v6, string memory outPath) internal {
        PoolKey memory key = _key(v6);
        IPoolManager pm = IPoolManager(vm.parseJsonAddress(v6, ".poolManager"));
        MockERC20 usdc = MockERC20(vm.parseJsonAddress(v6, ".mUSDC"));
        MockERC20 weth = MockERC20(vm.parseJsonAddress(v6, ".mWETH"));
        require(Currency.unwrap(key.currency0) == address(weth), "expects currency0 = mWETH");
        address me = vm.addr(pk);
        string memory v8 = vm.readFile(string.concat("script/out/deploy-", vm.toString(block.chainid), "-v8.json"));
        address depositor = vm.parseJsonAddress(v8, ".depositor");
        Out memory o;
        vm.startBroadcast(pk);
        (o.code0, o.code1) = HurdleVaultCodeV10.deploy();
        address[] memory hooks = new address[](1);
        hooks[0] = address(key.hooks);
        o.factory = new HurdleVaultFactoryV10(pm, hooks, o.code0, o.code1, keccak256(type(HurdleVaultV10).creationCode));
        o.block_ = block.number;
        o.bf = new BackedCuratorFactoryV10(IBackedVaultFactoryV10(address(o.factory)));
        o.par = new ParHistoryV10(600, 1008);
        o.b = o.bf.create(key, 2000, 200, 50, 3600, PREMIUM_BPS, me, 2000, "Hurdle Backing: v10 Floor");
        usdc.mint(me, BACK1 + 4000e6);
        weth.mint(me, DEPOSIT_WETH);
        usdc.approve(address(o.b), type(uint256).max);
        weth.approve(address(o.b), type(uint256).max);
        o.b.back(BACK1);
        _open(o.b, pm, key, depositor);
        vm.stopBroadcast();
        _write(o, me, outPath);
    }

    function _open(BackedCuratorV10 b, IPoolManager pm, PoolKey memory key, address depositor) internal {
        (uint160 sqrtP, int24 tick,,) = pm.getSlot0(key.toId());
        uint256 a1 = FullMath.mulDiv(FullMath.mulDiv(DEPOSIT_WETH, sqrtP, 1 << 96), sqrtP, 1 << 96) * 102 / 100;
        b.firstDeposit(DEPOSIT_WETH, a1, depositor);
        int24 mid = (tick / 10) * 10;
        b.rebalance(mid - 950, mid + 950);
    }

    function _write(Out memory o, address me, string memory outPath) internal {
        string memory k = "v10";
        vm.serializeUint(k, "chainId", block.chainid);
        vm.serializeAddress(k, "factory", address(o.factory));
        vm.serializeAddress(k, "vaultCode0", o.code0);
        vm.serializeAddress(k, "vaultCode1", o.code1);
        vm.serializeUint(k, "factoryStartBlock", o.block_);
        vm.serializeBytes32(k, "codeHash", o.factory.vaultCodeHash());
        vm.serializeAddress(k, "backedCuratorFactory", address(o.bf));
        vm.serializeAddress(k, "parHistory", address(o.par));
        vm.serializeAddress(k, "backedCurator", address(o.b));
        vm.serializeAddress(k, "backedVault", address(o.b.vault()));
        vm.serializeUint(k, "premiumBps", PREMIUM_BPS);
        vm.writeJson(vm.serializeAddress(k, "operator", me), outPath);
        console2.log("factory", address(o.factory));
        console2.log("backedFactory", address(o.bf));
        console2.log("parHistory", address(o.par));
        console2.log("backed", address(o.b));
        console2.log("vault", address(o.b.vault()));
    }
}
