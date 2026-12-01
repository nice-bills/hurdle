// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {IHurdleVault} from "../../src/IHurdleVault.sol";
import {BackedBase} from "../BackedCurator.t.sol";

/// "Sum of claims <= assets" for BackedCurator under random backing, transfers, claims, swaps, settlements and
/// operator range changes. The fixture is also the handler (its `act_*` functions are the fuzz targets).
///
/// forge-config: default.invariant.runs = 32
/// forge-config: default.invariant.depth = 40
contract BackedCuratorInvariantTest is BackedBase {
    address[] internal actors;
    bool internal ready;
    int24 internal tick;

    function _init() internal {}

    function setUp() public override {
        super.setUp();
        ready = true;
        _deployBacked(2000, OP);
        actors.push(OP);
        actors.push(B1);
        actors.push(B2);
        actors.push(B3);
        _open(3e18);
        _back(B1, 1e18);
        vm.prank(OP);
        t1.approve(address(backed), type(uint256).max);
        bytes4[] memory sel = new bytes4[](7);
        sel[0] = this.act_back.selector;
        sel[1] = this.act_transfer.selector;
        sel[2] = this.act_claim.selector;
        sel[3] = this.act_swing.selector;
        sel[4] = this.act_settle.selector;
        sel[5] = this.act_rebalance.selector;
        sel[6] = this.act_reclaimRedeem.selector;
        targetSelector(FuzzSelector({addr: address(this), selectors: sel}));
        targetContract(address(this));
    }

    function act_back(uint256 who, uint256 amount) external {
        _init();
        address a = actors[who % actors.length];
        amount = bound(amount, 1, 2e18);
        _give(a, amount);
        vm.prank(a);
        try backed.back(amount) {} catch {}
    }

    function act_transfer(uint256 from, uint256 to, uint256 amount) external {
        _init();
        address f = actors[from % actors.length];
        address t = actors[to % actors.length];
        amount = bound(amount, 0, backed.balanceOf(f));
        vm.prank(f);
        try backed.transfer(t, amount) {} catch {}
    }

    function act_claim(uint256 who) external {
        _init();
        vm.prank(actors[who % actors.length]);
        try backed.claimCarry() {} catch {}
    }

    function act_swing(uint256 steps, uint256 dir) external {
        _init();
        steps = bound(steps, 1, 6);
        for (uint256 i; i < steps; ++i) {
            tick = dir % 2 == 0 ? int24(int256(100 * (i + 1))) : -int24(int256(100 * (i + 1)));
            try this.moveToExt(tick) {} catch {}
        }
    }

    function moveToExt(int24 t) external {
        _moveTo(t);
    }

    function act_settle() external {
        _init();
        vm.warp(block.timestamp + 600);
        try vault.settle() {} catch {}
    }

    function act_rebalance(uint256 width) external {
        _init();
        int24 w = int24(int256(bound(width, 1, 10))) * 60;
        int24 c = _floorTick();
        vm.prank(OP);
        try backed.rebalance(c - w, c + w) {} catch {}
    }

    function act_reclaimRedeem(uint256 who) external {
        _init();
        try backed.reclaim() {} catch {}
        address a = actors[who % actors.length];
        uint256 bal = backed.balanceOf(a);
        if (bal == 0) return;
        vm.prank(a);
        try backed.redeem(bal) {} catch {}
    }

    // ---------------------------------------------------------------------

    /// Carry: the sum of every account's claim is at most the carry shares the contract holds.
    function invariant_carryClaimsNeverExceedAssets() public view {
        if (!ready) return;
        uint256 held = vault.balanceOf(address(backed)) - backed.returnedShares();
        uint256 sum;
        for (uint256 i; i < actors.length; ++i) sum += backed.pendingCarryShares(actors[i]);
        assertLe(sum, held, "carry claims exceed carry shares held");
    }

    /// Returned bond: what redeem still owes is at most what the contract holds.
    function invariant_returnedFundsCovered() public view {
        if (!ready) return;
        assertLe(backed.returnedTokens(), t1.balanceOf(address(backed)), "returned token1 not held");
        assertLe(backed.returnedShares(), vault.balanceOf(address(backed)), "returned shares not held");
    }

    /// Backing tokens: balances add up to the supply, and each token is claimed against the bond at most pro rata.
    function invariant_backingSupplyAddsUp() public view {
        if (!ready) return;
        uint256 sum;
        for (uint256 i; i < actors.length; ++i) sum += backed.balanceOf(actors[i]);
        assertEq(sum, backed.totalSupply(), "balances != supply");
        if (backed.totalSupply() > 0) {
            assertLe(FullMath.mulDiv(sum, backed.bondPerToken(), 10 ** backed.decimals()), backed.bondValue(), "bond overclaimed");
        }
    }

    /// The contract never holds idle token1 outside of returned bond (claims and backs pass straight through).
    function invariant_noStrandedToken1() public view {
        if (!ready) return;
        assertEq(t1.balanceOf(address(backed)), backed.returnedTokens(), "token1 stranded in the contract");
    }

    function test_invariantFixtureBuilds() public {
        _init();
        assertTrue(ready);
        assertEq(IHurdleVault(address(vault)).curator(), address(backed));
    }
}
