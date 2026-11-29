// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Hooks} from "v4-core/src/libraries/Hooks.sol";
import {IHooks} from "v4-core/src/interfaces/IHooks.sol";
import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {BeforeSwapDelta, BeforeSwapDeltaLibrary} from "v4-core/src/types/BeforeSwapDelta.sol";
import {LPFeeLibrary} from "v4-core/src/libraries/LPFeeLibrary.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {HurdleOracle} from "../HurdleOracle.sol";

/// Example: a dynamic-fee hook that also carries the Hurdle benchmark by inheriting HurdleOracle.
/// The LP fee rises with the pool's recent volatility, measured as how far spot sits from the 10-minute TWAP
/// (a fast move is when passive LPs are picked off): BASE_FEE plus FEE_PER_TICK pips per tick of deviation,
/// capped at MAX_FEE. The pool must be created with `LPFeeLibrary.DYNAMIC_FEE_FLAG` as its fee. Vaults on it work
/// unchanged: they read the oracle and the pool's real fee growth, and `HurdleVaultFactory` accepts it once it is
/// in the factory's allowlist. A dynamic-fee pool's vault calibrates its fee-credit cap on `hurdleCapFee()` (the base fee), not
/// on the flag; see README Limits.
contract HurdleDynamicFeeHook is HurdleOracle {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;

    uint24 public constant BASE_FEE = 500; // 0.05%
    uint24 public constant FEE_PER_TICK = 20; // +0.002% per tick of deviation
    uint24 public constant MAX_FEE = 10_000; // 1%
    uint32 public constant VOL_WINDOW = 10 minutes;

    constructor(IPoolManager _manager) HurdleOracle(_manager) {}

    function getHookPermissions() public pure override returns (Hooks.Permissions memory) {
        return Hooks.Permissions({
            beforeInitialize: false,
            afterInitialize: true,
            beforeAddLiquidity: false,
            afterAddLiquidity: false,
            beforeRemoveLiquidity: false,
            afterRemoveLiquidity: false,
            beforeSwap: true,
            afterSwap: false,
            beforeDonate: true,
            afterDonate: false,
            beforeSwapReturnDelta: false,
            afterSwapReturnDelta: false,
            afterAddLiquidityReturnDelta: false,
            afterRemoveLiquidityReturnDelta: false
        });
    }

    function afterInitialize(address, PoolKey calldata key, uint160, int24 tick)
        external
        override
        onlyPoolManager
        returns (bytes4)
    {
        require(LPFeeLibrary.isDynamicFee(key.fee), "NOT_DYNAMIC");
        _hurdleAfterInitialize(key, tick);
        return IHooks.afterInitialize.selector;
    }

    function beforeSwap(address, PoolKey calldata key, IPoolManager.SwapParams calldata, bytes calldata)
        external
        override
        onlyPoolManager
        returns (bytes4, BeforeSwapDelta, uint24)
    {
        _hurdleBeforeSwap(key);
        return (IHooks.beforeSwap.selector, BeforeSwapDeltaLibrary.ZERO_DELTA, currentFee(key) | LPFeeLibrary.OVERRIDE_FEE_FLAG);
    }

    function beforeDonate(address, PoolKey calldata, uint256, uint256, bytes calldata)
        external
        pure
        override
        returns (bytes4)
    {
        _hurdleBeforeDonate();
    }

    /// The fee a vault calibrates its fee-credit cap on (see HurdleVault): the base fee, so a vault on this pool
    /// is capped like a static 0.05% pool. In volatile periods the pool charges more than this, and the vault's
    /// par credit is then clipped at the base tier's cap (see README Limits).
    function hurdleCapFee() external pure returns (uint24) {
        return BASE_FEE;
    }

    /// The fee the next swap pays: BASE_FEE until the pool has VOL_WINDOW of history, then BASE_FEE plus the
    /// volatility surcharge.
    function currentFee(PoolKey calldata key) public view returns (uint24) {
        (, int24 spot,,) = poolManager.getSlot0(key.toId());
        int24 twap;
        try this.consult(key.toId(), VOL_WINDOW) returns (int24 t) {
            twap = t;
        } catch {
            return BASE_FEE;
        }
        uint256 dev = uint256(int256(spot > twap ? spot - twap : twap - spot));
        uint256 fee = BASE_FEE + dev * FEE_PER_TICK;
        return fee > MAX_FEE ? MAX_FEE : uint24(fee);
    }
}
