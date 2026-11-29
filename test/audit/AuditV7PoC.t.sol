// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

// PoCs for research/audit-v7.md, kept as regression tests. Each asserts the property the vault should have;
// they failed on the audited commits (ad90304) and pass with the fixes (one reentrancy guard on every entry
// point, supply re-read, dynamic-fee cap from the hook's declared fee, Transfer logs, code-hash check). Run with
//   forge test --match-path test/audit/AuditV7PoC.t.sol -vv

import {Test, Vm, console2} from "forge-std/Test.sol";
import {Deployers} from "v4-core/test/utils/Deployers.sol";
import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {Currency, CurrencyLibrary} from "v4-core/src/types/Currency.sol";
import {HurdleHook} from "../../src/HurdleHook.sol";
import {HurdleVault} from "../../src/HurdleVault.sol";
import {HurdleVaultFactory} from "../../src/HurdleVaultFactory.sol";
import {HurdleVaultCode} from "../../src/HurdleVaultCode.sol";
import {IHurdleVault} from "../../src/IHurdleVault.sol";
import {HurdleDynamicFeeHook} from "../../src/examples/HurdleDynamicFeeHook.sol";
import {HookMiner} from "../utils/HookMiner.sol";
import {VaultFixture} from "../VaultFixture.sol";

// ---------------------------------------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------------------------------------

interface ITokenSender {
    function tokensToSend(address from, address to, uint256 amount) external;
}

/// An ERC20 whose transferFrom calls the sender's registered hook first, as ERC777's `tokensToSend`
/// (registered through ERC1820) does. Nothing in the factory or the vault refuses such a token.
contract SenderHookToken is MockERC20 {
    mapping(address => bool) public hasHook;

    constructor() MockERC20("CB", "CB", 18) {}

    function registerHook() external {
        hasHook[msg.sender] = true;
    }

    function transferFrom(address from, address to, uint256 amount) public override returns (bool) {
        if (hasHook[from]) ITokenSender(from).tokensToSend(from, to, amount);
        return super.transferFrom(from, to, amount);
    }
}

/// A depositor that re-enters the vault from its own token hook.
contract ReentrantDepositor is ITokenSender {
    HurdleVault public immutable vault;
    bytes public reentry;

    constructor(HurdleVault v) {
        vault = v;
    }

    function setup(SenderHookToken a, MockERC20 b) external {
        a.registerHook();
        a.approve(address(vault), type(uint256).max);
        b.approve(address(vault), type(uint256).max);
    }

    function arm(bytes calldata d) external {
        reentry = d;
    }

    function deposit(uint256 shares) external payable {
        vault.deposit{value: msg.value}(shares, type(uint256).max, type(uint256).max);
    }

    function withdrawAll() external {
        vault.withdraw(vault.balanceOf(address(this)));
    }

    function tokensToSend(address, address, uint256) external override {
        if (reentry.length == 0) return;
        bytes memory d = reentry;
        delete reentry; // once
        (bool ok, bytes memory r) = address(vault).call(d);
        if (!ok) {
            assembly {
                revert(add(r, 32), mload(r))
            }
        }
    }

    receive() external payable {}
}

// ---------------------------------------------------------------------------------------------------------
// V7-M1: the reentrancy lock exists only in native vaults. In an ERC20 vault on a token with a sender hook,
// a deposit re-entered from inside its own transferFrom overwrites totalSupply with a stale value, and the
// attacker withdraws the other depositors' funds.
// ---------------------------------------------------------------------------------------------------------

contract V7ReentrantDepositErc20PoC is Test, Deployers {
    using PoolIdLibrary for PoolKey;

    address constant CURATOR = address(0xC0);
    address constant ALICE = address(0xA1);
    HurdleHook hook;
    HurdleVault vault;
    SenderHookToken cb;
    MockERC20 plain;

    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        cb = new SenderHookToken();
        plain = new MockERC20("P", "P", 18);
        cb.mint(address(this), 2 ** 200);
        plain.mint(address(this), 2 ** 200);
        address[3] memory routers = [address(swapRouter), address(modifyLiquidityRouter), address(donateRouter)];
        for (uint256 i; i < 3; ++i) {
            cb.approve(routers[i], type(uint256).max);
            plain.approve(routers[i], type(uint256).max);
        }
        (currency0, currency1) = address(cb) < address(plain)
            ? (Currency.wrap(address(cb)), Currency.wrap(address(plain)))
            : (Currency.wrap(address(plain)), Currency.wrap(address(cb)));
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) = HookMiner.find(address(this), flags, type(HurdleHook).creationCode, abi.encode(manager));
        hook = new HurdleHook{salt: salt}(manager);
        LIQUIDITY_PARAMS =
            IPoolManager.ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 2000e18, 0);
        (key,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1);
        vm.warp(block.timestamp + 600);

        vault = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 3600);
        _give(CURATOR, 10e18 + 5e18);
        vm.startPrank(CURATOR);
        MockERC20(Currency.unwrap(currency1)).approve(address(vault), type(uint256).max);
        MockERC20(Currency.unwrap(currency0)).approve(address(vault), type(uint256).max);
        vault.postBond(5e18);
        vault.firstDeposit(10e18, 10e18, ALICE); // ALICE: 20e18 - 1000 shares, idle 10e18 of each token
        vm.stopPrank();
    }

    function _give(address who, uint256 amt) internal {
        cb.transfer(who, amt);
        plain.transfer(who, amt);
    }

    function test_poc_reentrantDepositStealsOtherDepositors() public {
        vm.warp(block.timestamp + 60); // inside the deposit window
        ReentrantDepositor atk = new ReentrantDepositor(vault);
        _give(address(atk), 20e18);
        atk.setup(cb, plain);

        uint256 supply = vault.totalSupply(); // 20e18
        uint256 aliceShares = vault.balanceOf(ALICE);
        // Outer deposit of 1e18 shares; from inside its token pull, deposit `supply` shares again.
        atk.arm(abi.encodeCall(vault.deposit, (supply, type(uint256).max, type(uint256).max)));
        vm.expectRevert(HurdleVault.Reentrant.selector);
        atk.deposit(1e18);

        // The attack fails as a whole: nothing was minted or moved, and ALICE can still exit in full.
        assertEq(vault.totalSupply(), supply, "supply changed");
        assertEq(vault.balanceOf(address(atk)), 0, "attacker holds shares");
        assertEq(cb.balanceOf(address(atk)), 20e18, "attacker tokens moved");
        vm.prank(ALICE);
        (uint256 a0, uint256 a1) = vault.withdraw(aliceShares);
        assertApproxEqAbs(a0, 10e18, 1e6);
        assertApproxEqAbs(a1, 10e18, 1e6);
    }
}

// ---------------------------------------------------------------------------------------------------------
// V7-M2 (native variant): the lock blocks a nested deposit but not a nested withdraw. A withdraw from inside a
// native deposit's token1 pull is undone in totalSupply by the outer deposit's cached `supply`: the withdrawn
// shares stay in totalSupply with no owner, and their slice of NAV is locked forever (others are diluted).
// ---------------------------------------------------------------------------------------------------------

contract V7ReentrantWithdrawNativePoC is Test, Deployers {
    using PoolIdLibrary for PoolKey;

    address constant CURATOR = address(0xC0);
    address constant ALICE = address(0xA1);
    HurdleHook hook;
    HurdleVault vault;
    SenderHookToken usd;

    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        usd = new SenderHookToken();
        usd.mint(address(this), 2 ** 200);
        address[3] memory routers = [address(swapRouter), address(modifyLiquidityRouter), address(donateRouter)];
        for (uint256 i; i < 3; ++i) usd.approve(routers[i], type(uint256).max);
        currency0 = CurrencyLibrary.ADDRESS_ZERO;
        currency1 = Currency.wrap(address(usd));
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) = HookMiner.find(address(this), flags, type(HurdleHook).creationCode, abi.encode(manager));
        hook = new HurdleHook{salt: salt}(manager);
        LIQUIDITY_PARAMS =
            IPoolManager.ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 2000e18, 0);
        (key,) = initPoolAndAddLiquidityETH(currency0, currency1, IHooks(address(hook)), 3000, SQRT_PRICE_1_1, 2100e18);
        vm.warp(block.timestamp + 600);

        vault = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 3600);
        usd.transfer(CURATOR, 15e18);
        vm.deal(CURATOR, 10e18);
        vm.startPrank(CURATOR);
        usd.approve(address(vault), type(uint256).max);
        vault.postBond(5e18);
        vault.firstDeposit{value: 10e18}(10e18, 10e18, ALICE);
        vm.stopPrank();
    }

    function test_poc_withdrawInsideNativeDepositLeavesPhantomSupply() public {
        vm.warp(block.timestamp + 60);
        ReentrantDepositor atk = new ReentrantDepositor(vault);
        usd.transfer(address(atk), 30e18);
        vm.deal(address(atk), 30e18);
        vm.prank(address(atk));
        usd.registerHook();
        vm.prank(address(atk));
        usd.approve(address(vault), type(uint256).max);

        atk.deposit{value: 10e18}(10e18); // a normal deposit: 10e18 shares
        uint256 w = vault.balanceOf(address(atk));
        uint256 supply0 = vault.totalSupply();
        uint256 aliceValueBefore = vault.balanceOf(ALICE) * vault.nav() / supply0;

        // Small native deposit; inside its token1 pull, withdraw the 10e18 shares held: blocked by the guard.
        atk.arm(abi.encodeCall(vault.withdraw, (w)));
        vm.expectRevert(HurdleVault.Reentrant.selector);
        atk.deposit{value: 1e18}(1e18);

        uint256 owned = vault.balanceOf(ALICE) + vault.balanceOf(address(atk)) + 1000 + vault.bondShares();
        assertEq(vault.totalSupply(), owned, "phantom shares: supply > balances");
        assertEq(vault.totalSupply(), supply0, "supply changed");
        assertApproxEqRel(vault.balanceOf(ALICE) * vault.nav() / vault.totalSupply(), aliceValueBefore, 1e15);
    }
}

// ---------------------------------------------------------------------------------------------------------
// V7-M3: on the example dynamic-fee hook the vault's fee-credit cap is the 1000% APR ceiling (the key's fee is
// the dynamic flag), although the hook charges the 0.05% tier's base fee. A dominant-LP cross-block wash then
// drains an idle vault's bond ~12.5x faster than the same wash on a static 0.05% pool.
// ---------------------------------------------------------------------------------------------------------

contract V7DynamicFeeCapPoC is Test, Deployers {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant CURATOR = address(0xC0);
    address constant ALICE = address(0xA1);
    uint32 constant EPOCH = 3600;
    HurdleDynamicFeeHook dyn;
    HurdleVault vault;

    function setUp() public {
        vm.warp(1_000_000);
        deployFreshManagerAndRouters();
        deployMintAndApprove2Currencies();
        uint160 flags = uint160(Hooks.BEFORE_SWAP_FLAG | Hooks.AFTER_INITIALIZE_FLAG | Hooks.BEFORE_DONATE_FLAG);
        (, bytes32 salt) =
            HookMiner.find(address(this), flags, type(HurdleDynamicFeeHook).creationCode, abi.encode(manager));
        dyn = new HurdleDynamicFeeHook{salt: salt}(manager);
        LIQUIDITY_PARAMS =
            IPoolManager.ModifyLiquidityParams(TickMath.minUsableTick(60), TickMath.maxUsableTick(60), 2000e18, 0);
        (key,) = initPoolAndAddLiquidity(currency0, currency1, IHooks(address(dyn)), LPFeeLibrary.DYNAMIC_FEE_FLAG, SQRT_PRICE_1_1);
        for (uint256 i; i < 40; ++i) {
            vm.warp(block.timestamp + 60);
            vm.roll(block.number + 1);
            _wash(1e15);
        }
        vm.warp(block.timestamp + 60);
        vm.roll(block.number + 1);
        vault = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, EPOCH);
        MockERC20 t0 = MockERC20(Currency.unwrap(currency0));
        MockERC20 t1 = MockERC20(Currency.unwrap(currency1));
        t0.transfer(CURATOR, 5e18);
        t1.transfer(CURATOR, 7e18);
        vm.startPrank(CURATOR);
        t0.approve(address(vault), type(uint256).max);
        t1.approve(address(vault), type(uint256).max);
        vault.postBond(2e18);
        vault.firstDeposit(5e18, 5e18, ALICE); // idle: every wei of par's fee credit is bond drain
        vm.stopPrank();
    }

    function _wash(uint256 amt) internal {
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        swapRouter.swap(
            key, IPoolManager.SwapParams(true, -int256(amt), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
    }

    function test_poc_dynamicFeePoolDrainsBondBeyondTierCalibration() public {
        assertEq(vault.maxFeeAprBps(), 8_000, "dynamic-fee key is capped like the hook's declared 0.05% base fee");
        (uint64 ts,,,, uint256 nav0) = vault.start();
        uint256 bondBefore = vault.bond();
        for (uint256 t; t < EPOCH; t += 30) {
            vm.warp(block.timestamp + 30);
            vm.roll(block.number + 1);
            _wash(30e18);
        }
        vm.warp(ts + EPOCH);
        vm.roll(block.number + 1);
        vault.settle();
        uint256 drain = bondBefore - vault.bond();
        // What the same epoch may cost on the static 0.05% tier the base fee mirrors (80% APR).
        uint256 staticCap = nav0 * 8_000 * EPOCH / (10_000 * 365 days);
        console2.log("bond drained in one epoch (wei)      ", drain);
        console2.log("bound on a static 0.05% pool (wei)   ", staticCap);
        console2.log("ratio x100                           ", drain * 100 / staticCap);
        assertLe(drain, staticCap, "dynamic-fee pool lets a wash drain the bond beyond the 0.05% calibration");
    }
}

// ---------------------------------------------------------------------------------------------------------
// V7-L1: share mints and moves outside transfer/deposit/withdraw emit no Transfer event (settler bounty, carry,
// crystallize, shortfall re-lock, reclaimBond). Event-indexed ERC20 balances diverge from balanceOf.
// ---------------------------------------------------------------------------------------------------------

contract V7MissingTransferEventsPoC is VaultFixture {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    address constant KEEPER = address(0x4EE9);

    function _roundTrip(uint256 amt) internal {
        (uint160 s0,,,) = manager.getSlot0(key.toId());
        swapRouter.swap(
            key, IPoolManager.SwapParams(true, -int256(amt), TickMath.MIN_SQRT_PRICE + 1),
            PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
        swapRouter.swap(
            key, IPoolManager.SwapParams(false, -int256(1e30), s0), PoolSwapTest.TestSettings(false, false), ZERO_BYTES
        );
    }

    function test_poc_settlerBountyMintedWithoutTransferEvent() public {
        vault = _newVault(1e18);
        _recenter(vault, 600);
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + 10);
        for (uint256 i; i < 4; ++i) _roundTrip(5e18);
        vm.roll(block.number + 1);
        vm.warp(vault.epochStart() + vault.epochSeconds());

        vm.recordLogs();
        vm.prank(KEEPER);
        vault.settle();
        uint256 bounty = vault.balanceOf(KEEPER);
        assertGt(bounty, 0, "scenario: no bounty");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        uint256 minted;
        for (uint256 i; i < logs.length; ++i) {
            if (
                logs[i].emitter == address(vault) && logs[i].topics[0] == IHurdleVault.Transfer.selector
                    && address(uint160(uint256(logs[i].topics[2]))) == KEEPER
            ) minted += abi.decode(logs[i].data, (uint256));
        }
        // The keeper can transfer these shares, so an indexer sees it send tokens it never received.
        assertEq(minted, bounty, "bounty shares minted without a Transfer event");
    }
}

// ---------------------------------------------------------------------------------------------------------
// V7-L2: the factory takes its code holders on trust. `isVault` is true for whatever code they hold.
// ---------------------------------------------------------------------------------------------------------

contract NotAVault {
    address public curator = msg.sender;

    function withdraw(uint256) external pure returns (uint256, uint256) {
        return (0, 0); // keeps deposits
    }
}

contract V7FactoryCodeTrustPoC is VaultFixture {
    function _holder(bytes memory code) internal returns (address h) {
        bytes memory init = abi.encodePacked(hex"61", uint16(code.length), hex"80600c6000396000f3", code);
        assembly {
            h := create(0, add(init, 0x20), mload(init))
        }
    }

    function test_poc_factoryRegistersArbitraryCodeAsVault() public {
        address[] memory hooks = new address[](1);
        hooks[0] = address(hook);
        address h0 = _holder(type(NotAVault).creationCode);
        address h1 = _holder(hex"");
        // The factory pins the audited creation code's hash: other code cannot be registered as a vault.
        bytes32 expected = keccak256(type(HurdleVault).creationCode);
        vm.expectRevert(bytes("CODEHASH"));
        new HurdleVaultFactory(manager, hooks, h0, h1, expected);
        // The real code under a wrong expected hash fails the same way; the right hash works.
        (address k0, address k1) = HurdleVaultCode.deploy();
        vm.expectRevert(bytes("CODEHASH"));
        new HurdleVaultFactory(manager, hooks, k0, k1, keccak256("other"));
        HurdleVaultFactory f = new HurdleVaultFactory(manager, hooks, k0, k1, expected);
        assertEq(f.vaultCodeHash(), expected);
        vm.prank(CURATOR);
        HurdleVault v = f.create(key, 2000, 200, 50, 600);
        assertTrue(f.isVault(address(v)));
        assertGt(address(v).code.length, 20_000, "HurdleVault runtime is ~24 KB");
    }
}
