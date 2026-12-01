// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {HurdleVaultFactory} from "../src/HurdleVaultFactory.sol";
import {HurdleVaultCode} from "../src/HurdleVaultCode.sol";

/// @notice v8 deploy next to the live v6 and v7 (same hook, same mocks, same mWETH/mUSDC pool). v8 vaults pay carry only
///         above max(par, lazy twin) (research/concentration-neutral-carry.md). Reads script/out/deploy-<chainid>.json (v6).
///         Deploys the vault code data contracts and the v8 factory (allowlist: the v6 hook), then one demo vault on the
///         existing pool: a NARROW STATIC range (+-120 ticks), which under v7 earned carry from leverage alone and under
///         v8 earns none. Writes script/out/deploy-<chainid>-v8.json. Env: PRIVATE_KEY (the curator), DEPOSIT_WETH_WEI.
contract DeployV8 is Script {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    int24 constant TICK_SPACING = 10;
    uint16 constant CARRY_BPS = 2000;
    uint16 constant MIN_BOND_BPS = 200;
    int24 constant MAX_TICK_DEVIATION = 50;
    uint32 constant EPOCH = 3600;
    uint16 constant BOND_BPS = 1000; // 10% of the deposit, like v6/v7 Patient and Chaser
    int24 constant HALF_WIDTH = 120; // the demo vault's static range: +-120 ticks (about +-1.2%)

    struct Ctx {
        IPoolManager manager;
        HurdleHook hook;
        MockERC20 usdc;
        MockERC20 weth;
        PoolKey key;
        HurdleVaultFactory factory;
        address k0;
        address k1;
        address depositor;
        address vault;
        uint256 factoryBlock;
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        Ctx memory c = _load(pk);
        vm.startBroadcast(pk);
        (c.k0, c.k1) = HurdleVaultCode.deploy();
        address[] memory hooks = new address[](1);
        hooks[0] = address(c.hook);
        c.factory = new HurdleVaultFactory(c.manager, hooks, c.k0, c.k1, keccak256(type(HurdleVault).creationCode));
        c.factoryBlock = block.number;
        c.vault = _demoVault(c, vm.addr(pk));
        vm.stopBroadcast();
        _write(c);
    }

    function _load(uint256 pk) internal view returns (Ctx memory c) {
        string memory v6 = vm.readFile(string.concat("script/out/deploy-", vm.toString(block.chainid), ".json"));
        c.manager = IPoolManager(vm.parseJsonAddress(v6, ".poolManager"));
        c.hook = HurdleHook(vm.parseJsonAddress(v6, ".hook"));
        c.usdc = MockERC20(vm.parseJsonAddress(v6, ".mUSDC"));
        c.weth = MockERC20(vm.parseJsonAddress(v6, ".mWETH"));
        c.key = PoolKey({
            currency0: Currency.wrap(vm.parseJsonAddress(v6, ".currency0")),
            currency1: Currency.wrap(vm.parseJsonAddress(v6, ".currency1")),
            fee: uint24(vm.parseJsonUint(v6, ".fee")),
            tickSpacing: TICK_SPACING,
            hooks: IHooks(address(c.hook))
        });
        c.depositor = vm.addr(uint256(keccak256(abi.encode(pk, "hurdle-depositor"))));
    }

    /// Bond 10% of the deposit, first deposit to the depositor address, then the narrow static range.
    function _demoVault(Ctx memory c, address curator) internal returns (address) {
        HurdleVault v = c.factory.create(c.key, CARRY_BPS, MIN_BOND_BPS, MAX_TICK_DEVIATION, EPOCH);
        require(v.curator() == curator, "factory curator");
        (uint160 sqrtP, int24 tick,,) = c.manager.getSlot0(c.key.toId());
        uint256 a0 = vm.envOr("DEPOSIT_WETH_WEI", uint256(1 ether));
        // token1 matching a0 at spot plus 2% slack: the surplus is idle until the rebalance.
        uint256 a1 = FullMath.mulDiv(FullMath.mulDiv(a0, sqrtP, 1 << 96), sqrtP, 1 << 96) * 102 / 100;
        c.usdc.approve(address(v), type(uint256).max);
        c.weth.approve(address(v), type(uint256).max);
        v.postBond(a1 * BOND_BPS / 10_000);
        v.firstDeposit(a0, a1, c.depositor);
        int24 mid = (tick / TICK_SPACING) * TICK_SPACING;
        v.rebalance(mid - HALF_WIDTH, mid + HALF_WIDTH);
        return address(v);
    }

    function _write(Ctx memory c) internal {
        string memory outPath = string.concat(
            "script/out/deploy-", vm.toString(block.chainid), "-v8", vm.isContext(VmSafe.ForgeContext.ScriptBroadcast) ? "" : "-dryrun", ".json"
        );
        string memory o = "v8";
        vm.serializeUint(o, "chainId", block.chainid);
        vm.serializeAddress(o, "hook", address(c.hook));
        vm.serializeAddress(o, "factory", address(c.factory));
        vm.serializeAddress(o, "vaultCode0", c.k0);
        vm.serializeAddress(o, "vaultCode1", c.k1);
        vm.serializeUint(o, "factoryStartBlock", c.factoryBlock);
        vm.serializeAddress(o, "depositor", c.depositor);
        vm.serializeBytes32(o, "codeHash", c.factory.vaultCodeHash());
        string memory json = vm.serializeAddress(o, "anchorVault", c.vault);
        vm.writeJson(json, outPath);
        console2.log("factory", address(c.factory));
        console2.log("anchor vault (static +-120 ticks)", c.vault);
        console2.log("wrote", outPath);
    }
}
