// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";
import {stdStorage, StdStorage} from "forge-std/Test.sol";
import {ERC20} from "solmate/src/tokens/ERC20.sol";
import {Currency} from "v4-core/src/types/Currency.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId} from "v4-core/src/types/PoolId.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolSwapTest} from "v4-core/src/test/PoolSwapTest.sol";
import {HurdleHook} from "../src/HurdleHook.sol";
import {HurdleVault} from "../src/HurdleVault.sol";
import {IHurdleVault} from "../src/IHurdleVault.sol";
import {VaultFixture} from "./VaultFixture.sol";

/// Guard and edge-case tests that pin the vault's and hook's remaining branches: constructor limits,
/// zero-share and capacity reverts, token calls that return false, the empty vault, the unlock
/// callback guard and a rebalance whose price bands do not overlap. Each test names the guard it proves.
contract BranchCoverageTest is VaultFixture {
    using stdStorage for StdStorage;

    address constant BOB = address(0xB0);
    uint256 constant BOND = 0.6e18;

    function _t0() internal view returns (MockERC20) {
        return MockERC20(Currency.unwrap(currency0));
    }

    function _t1() internal view returns (MockERC20) {
        return MockERC20(Currency.unwrap(currency1));
    }

    /// A vault with no deposit yet (bond posted, curator funded).
    function _bareVault(uint256 bondAmount) internal returns (HurdleVault v) {
        v = new HurdleVault(manager, key, CURATOR, 2000, 200, 50, 600);
        _fund(CURATOR, address(v), 100e18, bondAmount + 100e18);
        if (bondAmount > 0) {
            vm.prank(CURATOR);
            v.postBond(bondAmount);
        }
    }

    // ---------------------------------------------------------------------
    // Constructor
    // ---------------------------------------------------------------------

    function test_constructorGuards() public {
        PoolKey memory k = key;
        vm.expectRevert(bytes("DEV"));
        new HurdleVault(manager, k, CURATOR, 2000, 200, 0, 600);
        vm.expectRevert(bytes("DEV")); // 4 rebalances x 100 ticks > the 200 bp floor
        new HurdleVault(manager, k, CURATOR, 2000, 200, 100, 600);
        vm.expectRevert(bytes("CARRY"));
        new HurdleVault(manager, k, CURATOR, 5001, 200, 50, 600);
        vm.expectRevert(bytes("BOND")); // above the 50% ceiling
        new HurdleVault(manager, k, CURATOR, 2000, 5001, 50, 600);
        vm.expectRevert(bytes("BOND")); // below the 1% floor
        new HurdleVault(manager, k, CURATOR, 2000, 99, 20, 600);
        vm.expectRevert(bytes("EPOCH"));
        new HurdleVault(manager, k, CURATOR, 2000, 200, 50, 599);
        k.currency0 = Currency.wrap(address(0));
        vm.expectRevert(bytes("NATIVE"));
        new HurdleVault(manager, k, CURATOR, 2000, 200, 50, 600);

        // The limits themselves are accepted.
        k = key;
        HurdleVault edge = new HurdleVault(manager, k, CURATOR, 5000, 100, 25, 600);
        assertEq(edge.carryBps(), 5000);
        assertEq(edge.minBondBps(), 100);
    }

    // ---------------------------------------------------------------------
    // Deposit and withdraw guards
    // ---------------------------------------------------------------------

    function test_firstDepositDustReverts() public {
        HurdleVault v = _bareVault(1e18);
        vm.prank(CURATOR);
        vm.expectRevert(IHurdleVault.ZeroShares.selector);
        v.firstDeposit(400, 400, ALICE); // value 800 <= the 1000 dead shares
    }

    function test_firstDepositWithoutBondExceedsCapacity() public {
        HurdleVault v = _bareVault(0);
        vm.prank(CURATOR);
        vm.expectRevert(HurdleVault.CapacityExceeded.selector);
        v.firstDeposit(10e18, 10e18, ALICE);
        // Only the curator starts a vault, and only once.
        vm.prank(BOB);
        vm.expectRevert(IHurdleVault.NotCurator.selector);
        v.firstDeposit(1e18, 1e18, BOB);
    }

    function test_zeroShareDepositAndWithdrawRevert() public {
        vault = _newVault(1e18);
        vm.prank(ALICE);
        vm.expectRevert(IHurdleVault.ZeroShares.selector);
        vault.deposit(0, 1e18, 1e18);
        vm.prank(ALICE);
        vm.expectRevert(IHurdleVault.ZeroShares.selector);
        vault.withdraw(0);
    }

    function test_depositIntoUnstartedVaultReverts() public {
        HurdleVault v = _bareVault(1e18);
        _fund(BOB, address(v), 1e18, 1e18);
        vm.prank(BOB);
        vm.expectRevert(IHurdleVault.ZeroShares.selector); // no supply to price a share against
        v.deposit(1e18, 1e18, 1e18);
    }

    // ---------------------------------------------------------------------
    // The empty vault: nothing deposited, nothing to settle, rebalance is a no-op
    // ---------------------------------------------------------------------

    function test_emptyVaultRebalanceAndSettleAreNoops() public {
        HurdleVault v = _bareVault(1e18);
        int24 c = _floorTick();
        vm.prank(CURATOR);
        v.rebalance(c - 120, c + 120);
        (,, uint128 liq) = v.position();
        assertEq(liq, 0, "nothing to deploy");
        assertEq(v.nav(), 0);

        vm.warp(block.timestamp + 600);
        v.settle(); // totalSupply == 0: only re-baselines
        assertEq(v.totalSupply(), 0);
        assertFalse(v.fired());
    }

    // ---------------------------------------------------------------------
    // Token calls that return false (a non-reverting ERC-20) must revert the call
    // ---------------------------------------------------------------------

    function test_firstDepositPullFailureReverts() public {
        HurdleVault v = _bareVault(1e18);
        vm.mockCall(address(_t0()), abi.encodeWithSelector(ERC20.transferFrom.selector, CURATOR), abi.encode(false));
        vm.prank(CURATOR);
        vm.expectRevert(bytes("T0"));
        v.firstDeposit(10e18, 10e18, ALICE);
        vm.clearMockedCalls();

        vm.mockCall(address(_t1()), abi.encodeWithSelector(ERC20.transferFrom.selector, CURATOR), abi.encode(false));
        vm.prank(CURATOR);
        vm.expectRevert(bytes("T1"));
        v.firstDeposit(10e18, 10e18, ALICE);
    }

    function test_depositPullFailureReverts() public {
        vault = _newVault(1e18);
        _fund(BOB, address(vault), 5e18, 5e18);
        vm.mockCall(address(_t0()), abi.encodeWithSelector(ERC20.transferFrom.selector, BOB), abi.encode(false));
        vm.prank(BOB);
        vm.expectRevert(bytes("T0"));
        vault.deposit(1e18, 5e18, 5e18);
        vm.clearMockedCalls();

        vm.mockCall(address(_t1()), abi.encodeWithSelector(ERC20.transferFrom.selector, BOB), abi.encode(false));
        vm.prank(BOB);
        vm.expectRevert(bytes("T1"));
        vault.deposit(1e18, 5e18, 5e18);
    }

    function test_withdrawTransferFailureReverts() public {
        vault = _newVault(1e18);
        vm.mockCall(address(_t0()), abi.encodeWithSelector(ERC20.transfer.selector, ALICE), abi.encode(false));
        vm.prank(ALICE);
        vm.expectRevert(bytes("T0"));
        vault.withdraw(1e18);
        vm.clearMockedCalls();

        vm.mockCall(address(_t1()), abi.encodeWithSelector(ERC20.transfer.selector, ALICE), abi.encode(false));
        vm.prank(ALICE);
        vm.expectRevert(bytes("T1"));
        vault.withdraw(1e18);
    }

    function test_postBondGuardsAndTransferFailure() public {
        vault = _newVault(1e18);
        vm.prank(BOB);
        vm.expectRevert(IHurdleVault.NotCurator.selector);
        vault.postBond(1);

        _fund(CURATOR, address(vault), 0, 1e18);
        vm.mockCall(address(_t1()), abi.encodeWithSelector(ERC20.transferFrom.selector, CURATOR), abi.encode(false));
        vm.prank(CURATOR);
        vm.expectRevert(bytes("T1"));
        vault.postBond(1e18);
    }

    function test_rebalanceByStrangerReverts() public {
        vault = _newVault(1e18);
        int24 c = _floorTick();
        vm.prank(BOB);
        vm.expectRevert(IHurdleVault.NotCurator.selector);
        vault.rebalance(c - 120, c + 120);
    }

    /// The vault's payment to the PoolManager must succeed: a false return reverts with PAY, both when the
    /// vault pays (curator rebalance) and when an in-kind depositor pays through the vault.
    function test_poolPaymentFailureReverts() public {
        vault = _newVault(1e18);
        int24 c = _floorTick();
        vm.mockCall(address(_t0()), abi.encodeWithSelector(ERC20.transfer.selector, address(manager)), abi.encode(false));
        vm.mockCall(address(_t1()), abi.encodeWithSelector(ERC20.transfer.selector, address(manager)), abi.encode(false));
        vm.prank(CURATOR);
        vm.expectRevert(bytes("PAY"));
        vault.rebalance(c - 120, c + 120);
        vm.clearMockedCalls();

        _recenter(vault, 120);
        _fund(BOB, address(vault), 5e18, 5e18);
        vm.mockCall(
            address(_t0()),
            abi.encodeWithSelector(ERC20.transferFrom.selector, BOB, address(manager)),
            abi.encode(false)
        );
        vm.mockCall(
            address(_t1()),
            abi.encodeWithSelector(ERC20.transferFrom.selector, BOB, address(manager)),
            abi.encode(false)
        );
        vm.prank(BOB);
        vm.expectRevert(bytes("PAY"));
        vault.deposit(1e18, 5e18, 5e18);
    }

    function test_unlockCallbackOnlyPoolManager() public {
        vault = _newVault(1e18);
        vm.prank(BOB);
        vm.expectRevert(bytes("PM"));
        vault.unlockCallback(abi.encode(uint8(0), bytes("")));
    }

    // ---------------------------------------------------------------------
    // reclaimBond pays out through a token that can return false
    // ---------------------------------------------------------------------

    function _failUntilFired(uint256 bondAmt) internal returns (int24 tick) {
        vault = _newVault(bondAmt);
        for (uint256 epoch; epoch < 12 && !vault.fired(); ++epoch) {
            _recenter(vault, 120);
            for (uint256 i; i < 10; ++i) {
                tick += 100;
                _moveTo(tick);
            }
            vm.warp(block.timestamp + 600);
            vault.settle();
        }
        assertTrue(vault.fired(), "never fired");
    }

    function test_reclaimBondTransferFailureReverts() public {
        int24 tick = _failUntilFired(BOND);
        (int24 lo,,) = vault.position();
        assertEq(lo, TickMath.minUsableTick(SPACING), "fire-time park did not happen");
        // The fire-time payouts drained the bond tokens, so put a remainder back (storage + tokens)
        // to reach the payout branch of reclaimBond.
        vm.mockCall(address(_t1()), abi.encodeWithSelector(ERC20.transfer.selector, CURATOR), abi.encode(false));
        _moveTo(tick);
        // Finish the park (permissionless), then reclaim: the token's false return must revert the call.
        bool reached;
        for (uint256 i; i < 10 && !reached; ++i) {
            vm.roll(block.number + 1);
            vm.warp(block.timestamp + 600);
            try vault.rebalance(0, 0) {} catch {}
            _t1().transfer(address(vault), 1e17);
            stdstore.target(address(vault)).sig("bond()").checked_write(uint256(1e17));
            vm.prank(CURATOR);
            try vault.reclaimBond() {
                revert("reclaim must not succeed when the token returns false");
            } catch (bytes memory err) {
                reached = bytes4(err) != HurdleVault.NotParked.selector;
                if (reached) assertEq(err, abi.encodeWithSignature("Error(string)", "T1"));
            }
        }
        assertTrue(reached, "never reached the payout");
    }

    // ---------------------------------------------------------------------
    // Rebalance when the three price bands are further apart than the swap may trade across
    // ---------------------------------------------------------------------

    /// After a +300 tick jump held for 12 minutes, the 10-min TWAP has caught up (so the gate passes) but the
    /// 30-min TWAP still lags by more than 2 x maxTickDeviation: the bands are disjoint, so the curator may
    /// re-range but the vault does not swap (spot is untouched).
    function test_swapBandsDisjointRerangesWithoutSwap() public {
        vault = _newVault(1e18);
        _recenter(vault, 120);
        vm.warp(block.timestamp + 1800);
        swapRouter.swap(
            key,
            IPoolManager.SwapParams(false, -int256(1e30), TickMath.getSqrtPriceAtTick(300)),
            PoolSwapTest.TestSettings(false, false),
            ZERO_BYTES
        );
        vm.warp(block.timestamp + 700);
        int24 spotBefore = _currentTick();
        assertGt(spotBefore, 250, "price did not move");

        int24 c = _floorTick();
        vm.prank(CURATOR);
        vault.rebalance(c - 120, c + 120);
        assertEq(_currentTick(), spotBefore, "no swap should have happened");
        (int24 lo, int24 hi,) = vault.position();
        assertEq(lo, c - 120);
        assertEq(hi, c + 120);
    }

    // ---------------------------------------------------------------------
    // One-sided vaults: the zero-amount transfer paths
    // ---------------------------------------------------------------------

    /// A vault that holds only one token pulls and pays only that token (no zero-value transfers).
    function test_oneSidedVaultSkipsZeroTransfers() public {
        // token1 only
        HurdleVault v = _bareVault(1e18);
        vm.prank(CURATOR);
        v.firstDeposit(0, 10e18, ALICE);
        uint256 before0 = _t0().balanceOf(ALICE);
        vm.prank(ALICE);
        (uint256 a0, uint256 a1) = v.withdraw(1e18);
        assertEq(a0, 0);
        assertGt(a1, 0);
        assertEq(_t0().balanceOf(ALICE), before0);

        // token0 only (a fresh bond-backed vault)
        HurdleVault w = _bareVault(1e18);
        vm.prank(CURATOR);
        w.firstDeposit(10e18, 0, ALICE);
        vm.prank(ALICE);
        (a0, a1) = w.withdraw(1e18);
        assertGt(a0, 0);
        assertEq(a1, 0);
    }

    /// reclaimBond with no bond tokens left (the fire-time payouts used them all) still unlocks the bond shares.
    function test_reclaimBondWithEmptyBond() public {
        int24 tick = _failUntilFired(BOND);
        assertEq(vault.bond(), 0, "bond tokens should be spent");
        _moveTo(tick);
        bool done;
        for (uint256 i; i < 10 && !done; ++i) {
            vm.roll(block.number + 1);
            vm.warp(block.timestamp + 600);
            try vault.rebalance(0, 0) {} catch {}
            vm.prank(CURATOR);
            try vault.reclaimBond() {
                done = true;
            } catch (bytes memory err) {
                assertEq(bytes4(err), HurdleVault.NotParked.selector);
            }
        }
        assertTrue(done, "reclaim never succeeded");
        assertEq(vault.bondShares(), 0);
    }

    // ---------------------------------------------------------------------
    // HurdleHook.consult input guards
    // ---------------------------------------------------------------------

    function test_consultUnknownPoolAndOversizedWindow() public {
        vm.expectRevert(HurdleHook.InsufficientHistory.selector);
        hook.consult(PoolId.wrap(bytes32(uint256(1234))), 600); // never initialized: no observations

        vm.expectRevert(HurdleHook.InsufficientHistory.selector);
        hook.consult(key, type(uint32).max); // window longer than the clock itself
    }
}
