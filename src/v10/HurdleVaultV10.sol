// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {IPoolManager} from "v4-core/src/interfaces/IPoolManager.sol";
import {IUnlockCallback} from "v4-core/src/interfaces/callback/IUnlockCallback.sol";
import {IERC20Minimal} from "v4-core/src/interfaces/external/IERC20Minimal.sol";
import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "v4-core/src/types/PoolId.sol";
import {Currency, CurrencyLibrary} from "v4-core/src/types/Currency.sol";
import {BalanceDelta} from "v4-core/src/types/BalanceDelta.sol";
import {SafeCast} from "v4-core/src/libraries/SafeCast.sol";
import {StateLibrary} from "v4-core/src/libraries/StateLibrary.sol";
import {TickMath} from "v4-core/src/libraries/TickMath.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {LiquidityAmounts} from "v4-core/test/utils/LiquidityAmounts.sol";
import {IHurdleVault} from "../IHurdleVault.sol";

interface IHurdleOracleV10 {
    function twapTick(PoolId id) external view returns (int24);
    function consult(PoolId id, uint32 secondsAgo) external view returns (int24);
    function referenceTick(PoolId id) external view returns (int24);
    function referenceFeeGrowth(PoolId id) external view returns (uint256, uint256);
}

/// v10: par is EXACT (no fee-APR cap; research/exact-par.md), deposits are bounded by third-party pool depth (the wash
/// bound), and depositors pay a per-vault floor premium into the bond (research/v10-design.md, research/floor-premium.md).
/// A curator vault settled against the passive full-range benchmark ("par").
/// Each settlement: par = navStart/(2 s0) * (2 s1 + dfg0*P1 + dfg1), all at the hook's TWAP price.
/// Miss par: the bond pays depositors the shortfall (locked bond shares first, then bond tokens) and
/// the amount is recorded as `deficit`. Beat par: the excess first refills the bond (as locked bond
/// shares) up to `deficit`, then the curator gets `carryBps` of the rest as free shares. `deficit` is
/// owed by depositor shares only (not bond shares or the curator's own free shares, which were never
/// paid), so noise around par nets out between curator and depositors instead of draining the bond. Bond value below `minBondBps` of NAV (e.g. after
/// NAV grew): deposits and curator rebalances are blocked until the curator tops up. A shortfall
/// payment that leaves the bond below half of `minBondBps`: the curator is fired and the vault is
/// parked full range (50/50) — i.e. it becomes par. Beating par never fires the curator.
/// Tokens: plain ERC20, or native ETH as currency0 (v4 sorts currencies, so address(0) is always currency0
/// and the bond/NAV currency, token1, is always an ERC20). Fee-on-transfer/rebasing tokens are unsupported.
/// Native vaults: deposits take ETH as msg.value (excess refunded), withdrawals pay ETH out last, after all state is final.
/// The oracle is the pool's hook and is not checked here: depositors must check that `poolKey.hooks`
/// is the canonical HurdleHook (README lists its address).
contract HurdleVaultV10 is IHurdleVault, IUnlockCallback {
    using PoolIdLibrary for PoolKey;
    using StateLibrary for IPoolManager;
    using CurrencyLibrary for Currency;

    /// Each rebalance can lose at most ~maxTickDeviation bps of NAV to a sandwich: its swap is
    /// price-limited to the intersection of referenceTick ± maxTickDeviation and 10-min and 30-min TWAP ± maxTickDeviation,
    /// and the referenceTick (block-open price) cannot be moved within the block. Capping rebalances per
    /// epoch keeps 4 x maxTickDeviation <= minBondBps, so a curator (or MEV) cannot extract more than the
    /// bond in one epoch versus the block-open price. Residual: a price held off-market across a block
    /// boundary passes every check (that costs the attacker a block of arbitrage exposure).
    uint256 public constant MAX_REBALANCES_PER_EPOCH = 4;
    /// Floor premium ceiling, bps of depositor NAV per year.
    uint256 public constant MAX_PREMIUM_BPS = 500;
    /// Wash bound (research/exact-par.md): the vault's full-range-equivalent liquidity may be at most this share of the
    /// pool's third-party in-range liquidity (50%), so a wash trade costs more in fees to third parties than any
    /// depositor can collect from the bond.
    uint256 public constant MAX_DEPTH_BPS = 5_000;
    /// In-kind deposits are refused while `deficit` exceeds this share of NAV (1 bp): a newcomer would
    /// otherwise help refill the bond for payouts that earlier holders received.
    uint256 private constant DEFICIT_TOLERANCE_BPS = 1;
    /// In-kind deposits are open for this long after each epoch settlement. A deposit in the window
    /// first re-baselines par (a short settle that keeps the epoch clock and rebalance count), so a
    /// newcomer neither pays for nor collects performance from before it joined, and a third party
    /// settling first cannot close the window.
    uint256 public constant DEPOSIT_WINDOW = 300;
    /// A bonded curator's rebalances gate on a 10-min TWAP (not the 30-min one used for valuation), so the curator
    /// can act minutes after a real move. The 10- and 30-min TWAPs must still agree within
    /// MAX_REBALANCES_PER_EPOCH x maxTickDeviation, so moving the gate still means holding the price
    /// across blocks for ~10 min, and the swap stays bounded by the 10-min, 30-min and block-open bands. Fired-vault parks keep the 30-min gate.
    uint32 public constant REBALANCE_TWAP_WINDOW = 600;
    /// Share of the curator's carry (free shares) paid to whoever calls `settle()` on schedule, so a
    /// keeper is paid to keep epochs short. Minted out of the curator's carry, never from depositors or
    /// the bond; once minted they are ordinary non-curator shares, covered by the bond like any other.
    uint256 public constant SETTLER_BOUNTY_BPS = 500;
    /// Shares burned on the first deposit so a donation cannot inflate the share price.
    uint256 private constant DEAD_SHARES = 1000;
    uint256 private constant Q96 = 1 << 96;
    uint256 private constant Q128 = 1 << 128;
    /// Reference liquidity the lazy twin is measured on (a ratio, so any large round number).
    uint128 private constant REF_LIQ = 1e27;
    // Transient slots (EIP-1153) for native deposits: reentrancy lock and the in-flight msg.value.
    uint256 private constant LOCK_SLOT = 0x9765082f402c5bfede465dd752e9564092f9adbd2899505d381566947c07aa6b; // keccak256("hurdle.vault.lock")
    uint256 private constant PENDING_SLOT = 0xba3d4ef2678cacaa768a2f0cd495bdeadefd16125df00ba350699f8a6ce49c18; // keccak256("hurdle.vault.pending")
    bytes32 private constant SALT = bytes32(0);
    bytes32 private constant SALT_PIN = bytes32(uint256(1));

    IPoolManager public immutable manager;
    IHurdleOracleV10 public immutable oracle;
    address public immutable curator;
    uint16 public immutable carryBps;
    uint16 public immutable minBondBps;
    /// Floor premium: bps of depositor NAV per year, paid by depositor shares into the bond at each settlement.
    uint16 public immutable premiumBps;
    /// Max |spot - TWAP| in ticks for operations that price or mint at spot.
    int24 public immutable maxTickDeviation;
    /// Epoch length. settle() is gated by it; deposit/withdraw settle only once it has elapsed.
    uint32 public immutable epochSeconds;
    /// currency0 is native ETH (token0 is then address(0), which tells integrators the vault is native: balances are read from address(this).balance).
    bool private immutable _native;
    IERC20Minimal public immutable token0;
    IERC20Minimal public immutable token1;

    PoolKey internal poolKey; // (no public getter: its code is needed under the EIP-170 limit; the factory event and `poolId` identify the pool)
    PoolId public immutable poolId;

    bool public fired;
    uint256 public bond;
    /// Shortfall the bond has paid and the curator has not yet earned back. Recouped at 100%
    /// before any carry, so a curator who beats par over many epochs isn't drained by the bad ones.
    uint256 public deficit;
    /// Curator shares held as bond (count toward bond value, cannot be withdrawn, burned first on shortfall).
    uint256 public bondShares;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;

    int24 private _tickLower;
    int24 private _tickUpper;
    uint128 private _liquidity;

    /// Benchmark start point, reset at every settlement.
    struct Start {
        uint64 timestamp;
        uint160 sqrtPriceX96;
        uint256 feeGrowth0X128;
        uint256 feeGrowth1X128;
        uint256 nav;
    }

    Start public start;
    /// Start of the current epoch: settle() and the rebalance count run on this clock. `start` (par's
    /// baseline) also moves on deposit re-baselines; `epochStart` does not.
    uint64 public epochStart;
    uint64 public firedAt;
    uint256 public rebalancesThisEpoch;
    /// ERC20 allowances (declared last: earlier slots keep their layout).
    mapping(address => mapping(address => uint256)) public allowance;
    /// The carry hurdle's "lazy twin" range: the narrowest range the vault held since the last re-baseline
    /// (equal ticks: none yet). See `lazyTwin`.
    int24 private _twinLo;
    int24 private _twinHi;
    /// A 1-unit "pin" position (SALT_PIN) on the twin range, kept while the vault's own position is elsewhere so the
    /// twin's ticks stay initialized: v4 clears a tick's fee growth when its last liquidity leaves, and the twin's
    /// inside growth is read from those ticks (equal ticks: no pin).
    int24 private _pinLo;
    int24 private _pinHi;
    /// Total floor premium ever moved from depositors to the bond (token1 value at TWAP).
    uint256 public premiumEarned;
    /// Free shares minted to the curator by premium settlements to keep its value unchanged (a rebase, not carry).
    uint256 public premiumLift;
    /// The pool's fee growth inside [_twinLo, _twinHi] (per unit liquidity, X128) at the baseline, less what the twin had
    /// already earned then (nonzero only after a mid-epoch narrowing): twin growth = inside growth now - base.
    uint256 private _twinBase0X128;
    uint256 private _twinBase1X128;

    event PremiumPaid(uint256 premium, uint256 bondSharesMinted);

    error PriceDeviation();
    error EpochNotOver();
    /// The vault's liquidity would exceed MAX_DEPTH_BPS of the pool's third-party in-range liquidity.
    error PoolTooThin();
    /// AUM cap = bond / minBondBps: a deposit may not push the bond below the firing floor.
    error CapacityExceeded();
    error TooManyRebalances();
    error AlreadyParked();
    /// In-kind deposits are only accepted within DEPOSIT_WINDOW (300 s) of the epoch start (deposit() settles a finished epoch first).
    error DepositWindowClosed();
    error NotFired();
    /// reclaimBond needs the fired vault parked full range (≤ 2% of NAV idle).
    error NotParked();
    /// The bond has not yet been refilled for past shortfall payments (see `deficit`).
    error DeficitOutstanding();
    /// Bond value is below `minBondBps` of NAV: the curator must postBond before rebalancing.
    error BondBelowFloor();
    /// More than the curator's `maxIdleBps` of NAV was left outside the position (e.g. a front-run
    /// pushed spot to the swap bound). Reverting keeps the epoch's rebalance count.
    error RebalanceIncomplete();
    error NotFirstDeposit();
    error Slippage();
    error OnlySelf();
    /// ETH sent to an ERC20 vault, or a native deposit that did not cover the ETH it needs.
    error EthMismatch();
    error Reentrant();
    error EthTransferFailed();

    constructor(
        IPoolManager _manager,
        PoolKey memory _key,
        address _curator,
        uint16 _carryBps,
        uint16 _minBondBps,
        int24 _maxTickDeviation,
        uint32 _epochSeconds,
        uint16 _premiumBps
    ) {
        require(_maxTickDeviation > 0 && MAX_REBALANCES_PER_EPOCH * uint24(_maxTickDeviation) <= _minBondBps, "DEV");
        require(_carryBps <= 5000, "CARRY");
        require(_minBondBps >= 100 && _minBondBps <= 5000, "BOND");
        require(_epochSeconds >= 600, "EPOCH");
        require(_premiumBps <= MAX_PREMIUM_BPS, "PREMIUM");
        premiumBps = _premiumBps;
        epochSeconds = _epochSeconds;
        manager = _manager;
        oracle = IHurdleOracleV10(address(_key.hooks));
        poolKey = _key;
        poolId = _key.toId();
        curator = _curator;
        carryBps = _carryBps;
        minBondBps = _minBondBps;
        maxTickDeviation = _maxTickDeviation;
        _native = Currency.unwrap(_key.currency0) == address(0);
        token0 = IERC20Minimal(Currency.unwrap(_key.currency0));
        token1 = IERC20Minimal(Currency.unwrap(_key.currency1));
    }

    // ---------------------------------------------------------------------
    // Depositors
    // ---------------------------------------------------------------------

    /// First deposit only, by the curator (so nobody can front-run the vault's start), with shares
    /// minted to `receiver` (a depositor, covered by the bond unless it is the curator). Valued at TWAP
    /// (spot/reference checked), idle until the curator rebalances. Starts the benchmark from this block.
    function firstDeposit(uint256 amount0, uint256 amount1, address receiver) external payable returns (uint256 shares) {
        _onlyCurator();
        _enterEth();
        if (totalSupply != 0) revert NotFirstDeposit();
        uint160 sqrtP = _checkedTwapSqrtPrice();
        uint256 value = _value(amount0, amount1, sqrtP);
        if (value <= DEAD_SHARES) revert ZeroShares();
        shares = value - DEAD_SHARES;
        balanceOf[address(0)] += DEAD_SHARES;
        _pull(amount0, amount1);
        _holdExcessEth(amount0);
        balanceOf[receiver] += shares;
        totalSupply += DEAD_SHARES + shares;
        _log(address(0), receiver, shares);
        (uint256 fg0, uint256 fg1) = _blockOpenFees();
        _resetStart(sqrtP, fg0, fg1, navAt(sqrtP));
        _newEpoch();
        if (bondValue() * 10_000 < uint256(minBondBps) * value) revert CapacityExceeded();
        _checkDepth();
        emit Deposited(receiver, amount0, amount1, shares);
        _exitEth();
    }

    /// Buy `shares` in kind: pays exactly what withdraw(shares) would pay out, rounded up (idle pro rata
    /// plus the same fraction of the position's liquidity, added at spot). No price is used, so a
    /// deposit/withdraw round trip cannot trade with the vault. Only within DEPOSIT_WINDOW of an epoch
    /// settlement, after par is re-baselined to this block (no carry or shortfall pending), and only
    /// while no shortfall is still owed to the bond (`deficit` within 1 bp of NAV; not checked once fired,
    /// since a fired vault never recoups), so a newcomer neither pays for nor collects past performance. Spot, block-open price and TWAP must agree, so a
    /// same-block sandwich cannot skew the liquidity it adds. See previewDeposit for a quote.
    function deposit(uint256 shares, uint256 max0, uint256 max1)
        external
        payable
        returns (uint256 amount0, uint256 amount1)
    {
        if (shares == 0) revert ZeroShares();
        _enterEth();
        _maybeSettle(msg.sender); // also realizes accrued fees, so the add below carries none
        if (block.timestamp > epochStart + DEPOSIT_WINDOW) revert DepositWindowClosed();
        if (start.timestamp != block.timestamp) _settle(false, address(0)); // re-baseline par to this block
        uint256 supply = totalSupply;
        if (supply == 0) revert ZeroShares();
        uint256 navBefore = navAt(_checkedTwapSqrtPrice());
        // A fired vault takes deposits only while parked (it is then par, so no bond is needed). If the
        // fire-time park failed it still holds the fired curator's range with no bond behind it: refuse.
        if (fired && !_parked()) revert NotParked();
        // A fired vault skips this gate: carry/recoup never runs again, so a newcomer cannot share a recoup
        // and only the fired curator's reclaimBond would ever clear `deficit`. The deficit is owed by
        // depositor shares only (not bond shares or the curator's free shares), so compare it with their NAV.
        if (!fired && deficit * 10_000 * supply > navBefore * (supply - _excluded()) * DEFICIT_TOLERANCE_BPS) {
            revert DeficitOutstanding();
        }
        amount0 = FullMath.mulDivRoundingUp(_idle0(), shares, supply);
        amount1 = FullMath.mulDivRoundingUp(_idle1(), shares, supply);
        _pull(amount0, amount1);
        uint128 liq = SafeCast.toUint128(FullMath.mulDivRoundingUp(_liquidity, shares, supply));
        if (liq > 0) {
            (int256 d0, int256 d1) = _modify(_tickLower, _tickUpper, int256(uint256(liq)), msg.sender);
            _liquidity += liq;
            amount0 += uint256(-d0);
            amount1 += uint256(-d1);
        }
        if (amount0 > max0 || amount1 > max1) revert Slippage();
        _holdExcessEth(amount0);

        // Mirror of withdraw: the benchmark grows by the same fraction as the holdings.
        start.nav = FullMath.mulDiv(start.nav, supply + shares, supply);
        balanceOf[msg.sender] += shares;
        totalSupply += shares; // re-read: never write back a supply cached before the token pulls
        _log(address(0), msg.sender, shares);
        // A fired vault is parked passive (it is par), so it needs no bond behind new deposits.
        if (!fired && _belowFloor()) revert CapacityExceeded();
        if (!fired) _checkDepth();
        emit Deposited(msg.sender, amount0, amount1, shares);
        _exitEth();
    }

    /// Pro-rata in kind: no pricing, so no price check is needed. Never blocked by settlement or price
    /// failures: settling and crystallizing run as self-calls whose reverts are skipped. (Gas griefing a
    /// self-call into an out-of-gas leaves 1/64 of the gas, far less than the payout below needs.)
    /// Mid-epoch while ahead of par, the withdrawn shares first pay their pro-rata share of the pending
    /// recoup and carry (see crystallize).
    /// shortcut: a mid-epoch withdrawal leaves without that partial epoch's par guarantee; fine for epochs of hours, add pro-rata settlement for long epochs.
    function withdraw(uint256 shares) external returns (uint256 amount0, uint256 amount1) {
        if (shares == 0) revert ZeroShares();
        _lock();
        try this.settleForWithdraw(msg.sender) {}
        catch {
            _realize(); // still realize fees: removal would hand them all over
        }
        // The withdrawer's pro-rata share of the deficit leaves with them (recouped by crystallize when
        // ahead of par, forgiven otherwise), so remaining holders' per-share charge is unchanged.
        uint256 deficitBefore = deficit;
        // Deficit is owed by depositor shares only; the curator's own shares carry none.
        uint256 owedDeficit =
            msg.sender == curator ? 0 : FullMath.mulDiv(deficitBefore, shares, totalSupply - _excluded());
        uint256 burn = shares;
        if (!fired && start.timestamp != block.timestamp) {
            try this.crystallize(msg.sender, shares) returns (uint256 paidShares) {
                burn -= paidShares;
            } catch {}
        }
        deficit = deficitBefore - owedDeficit;
        uint256 supply = totalSupply;
        balanceOf[msg.sender] -= burn;
        _log(msg.sender, address(0), burn);

        amount0 = FullMath.mulDiv(_idle0(), burn, supply);
        amount1 = FullMath.mulDiv(_idle1(), burn, supply);
        uint128 liq = uint128(FullMath.mulDiv(_liquidity, burn, supply));
        if (liq > 0) {
            (int256 d0, int256 d1) = _modify(_tickLower, _tickUpper, -int256(uint256(liq)));
            _liquidity -= liq;
            amount0 += uint256(d0);
            amount1 += uint256(d1);
            // The last liquidity leaving clears the twin's ticks (a vault with no liquidity has no twin).
            if (_liquidity == 0) _twinHi = _twinLo;
        }

        start.nav = FullMath.mulDiv(start.nav, supply - burn, supply);
        totalSupply -= burn;
        if (amount1 > 0) _send1(msg.sender, amount1);
        emit Withdrawn(msg.sender, shares, amount0, amount1);
        // Last: all state is final, so a reentrant call from the recipient sees a consistent vault.
        if (amount0 > 0) _pay0(msg.sender, amount0);
        _unlock();
    }

    /// Self-call target for withdraw (so a revert here cannot block exits).
    function settleForWithdraw(address settler) external {
        _onlySelf();
        _maybeSettle(settler);
    }

    /// Self-call target for withdraw: `owner`'s `shares` pay their pro-rata share of what _reward would
    /// take if the vault settled now (recoup into bond shares first, then carry), by transferring shares.
    /// Returns the shares moved. So exiting just before a good settle does not dodge carry.
    function crystallize(address owner, uint256 shares) external returns (uint256 paidShares) {
        _onlySelf();
        if (owner == curator) return 0; // the curator's own carry and recoup are paid to itself
        uint160 s = _twapSqrtPrice();
        uint256 navNow = navAt(s);
        (uint256 benchNow, uint256 gap) = _benchNow(s);
        if (navNow <= benchNow) return 0;
        uint256 t = totalSupply;
        uint256 excess = FullMath.mulDiv(navNow - benchNow, shares, t);
        uint256 owedDeficit = FullMath.mulDiv(deficit, shares, t - _excluded());
        uint256 recoup = excess < owedDeficit ? excess : owedDeficit;
        uint256 take = recoup + _carry(excess - recoup, FullMath.mulDiv(gap, shares, t));
        if (take == 0) return 0;
        paidShares = FullMath.mulDivRoundingUp(take, t, navNow);
        uint256 toBond = FullMath.mulDiv(paidShares, recoup, take);
        balanceOf[owner] -= paidShares;
        bondShares += toBond;
        balanceOf[curator] += paidShares - toBond;
        _log(owner, curator, paidShares); // locked bond shares count as the curator's in Transfer logs
    }

    /// Self-call target for the fire-time park, so a failed park cannot revert the settlement.
    function park() external {
        _onlySelf();
        (int24 lo, int24 hi) = _fullRange();
        _redeploy(lo, hi);
    }

    // ---------------------------------------------------------------------
    // Shares (ERC20)
    // ---------------------------------------------------------------------

    function name() external pure returns (string memory) {
        return "Hurdle Vault Share";
    }

    function symbol() external pure returns (string memory) {
        return "hvSHARE";
    }

    function decimals() external pure returns (uint8) {
        return 18;
    }

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
        _transfer(from, to, amount);
        return true;
    }

    /// Depositor-to-depositor only. `deficit` and the carry/recoup formulas are per depositor share (aggregate
    /// over `totalSupply - _excluded()`), and a move between non-curator holders changes neither the supply nor
    /// the excluded shares, so every accounting identity is untouched. The curator can neither send (its free
    /// shares are bond-like: moving them would change `_excluded()` and the deficit share) nor receive (it
    /// could not then be diluted by its own shares' carry). Locked bond shares are not balances at all.
    function _transfer(address from, address to, uint256 amount) private {
        if (from == curator || to == curator || to == address(0) || to == address(this)) revert NotTransferable();
        _lock();
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        _log(from, to, amount);
        _unlock();
    }

    // ---------------------------------------------------------------------
    // Curator
    // ---------------------------------------------------------------------

    function postBond(uint256 amount1) external {
        _onlyCurator();
        if (fired) revert CuratorFired();
        _lock();
        require(token1.transferFrom(msg.sender, address(this), amount1), "T1");
        bond += amount1;
        // Fresh bond tokens settle the curator's debt to the bond first (deficit is in token1 value, like
        // the bond): a curator in a drawdown can reopen deposits by paying back what the bond paid out,
        // instead of waiting to earn it back from excess over par.
        uint256 d = deficit;
        if (d > 0) deficit = amount1 < d ? d - amount1 : 0;
        emit BondPosted(amount1, bond);
        _unlock();
    }

    /// Move all liquidity to [tickLower, tickUpper], swapping idle balances to the range's ratio.
    /// No bound on what is left idle; see the overload.
    function rebalance(int24 tickLower, int24 tickUpper) external {
        _lock();
        _rebalance(tickLower, tickUpper, 10_000);
        _unlock();
    }

    /// As above, but reverts RebalanceIncomplete if more than `maxIdleBps` of NAV is left outside the
    /// position, so a front-run that pins spot at the swap bound costs the curator no rebalance slot.
    /// After firing, anyone may call either overload to finish parking full range, until it is parked;
    /// those calls are not counted. Each still swaps within the same price bands, so a manipulator can
    /// cost a few bp per call while the park is incomplete; once parked, calls revert AlreadyParked.
    function rebalance(int24 tickLower, int24 tickUpper, uint16 maxIdleBps) external {
        _lock();
        _rebalance(tickLower, tickUpper, maxIdleBps);
        _unlock();
    }

    function _rebalance(int24 tickLower, int24 tickUpper, uint16 maxIdleBps) private {
        bool wasFired = fired;
        if (!wasFired && msg.sender != curator) revert NotCurator();
        _maybeSettle(msg.sender); // a finished epoch is settled (and the counter reset) before new risk is taken
        if (fired) {
            if (!wasFired) return; // this settle fired the curator and parked: the curator's range is void
            if (_parked()) revert AlreadyParked();
            (tickLower, tickUpper) = _fullRange();
        } else {
            // Below the floor the bond no longer covers MAX_REBALANCES_PER_EPOCH worst-case swaps.
            if (_belowFloor()) revert BondBelowFloor();
            if (++rebalancesThisEpoch > MAX_REBALANCES_PER_EPOCH) revert TooManyRebalances();
        }
        _redeploy(tickLower, tickUpper);
        if (_idleBps() > maxIdleBps) revert RebalanceIncomplete();
    }

    function _pull(uint256 amount0, uint256 amount1) private {
        if (amount0 > 0 && !_isNative()) require(token0.transferFrom(msg.sender, address(this), amount0), "T0");
        if (amount1 > 0) require(token1.transferFrom(msg.sender, address(this), amount1), "T1");
    }

    function _fullRange() private view returns (int24, int24) {
        return (TickMath.minUsableTick(poolKey.tickSpacing), TickMath.maxUsableTick(poolKey.tickSpacing));
    }

    /// Parked full range with at most 2% of NAV idle (what a finished fire-time park looks like).
    function _parked() private view returns (bool) {
        (int24 lo, int24 hi) = _fullRange();
        return _tickLower == lo && _tickUpper == hi && _idleBps() * 50 <= 10_000;
    }

    /// Shares that do not owe `deficit`: locked bond shares and the curator's free shares. The dead
    /// shares keep `totalSupply - _excluded()` above zero.
    function _excluded() private view returns (uint256) {
        return bondShares + balanceOf[curator];
    }

    /// Share of NAV (bps) sitting outside the position (e.g. a swap that hit its price bound).
    function _idleBps() private view returns (uint256) {
        uint160 s = _twapSqrtPrice();
        uint256 navNow = navAt(s);
        if (navNow == 0) return 0;
        return FullMath.mulDiv(_value(_idle0(), _idle1(), s), 10_000, navNow);
    }

    /// Bond value below `minBondBps` of NAV.
    function _belowFloor() private view returns (bool) {
        return bondValue() * 10_000 < uint256(minBondBps) * _navTwap();
    }

    // ---------------------------------------------------------------------
    // Settlement
    // ---------------------------------------------------------------------

    function settle() external {
        if (block.timestamp < epochStart + epochSeconds) revert EpochNotOver();
        _lock();
        _settle(true, msg.sender);
        _unlock();
    }

    /// After firing, once the vault is parked full range and a full epoch has passed, the curator takes
    /// back what is left of its bond (tokens, and bond shares as free shares). The parked vault holds the
    /// passive position par describes, so the guarantee no longer needs collateral.
    function reclaimBond() external {
        _onlyCurator();
        if (!fired) revert NotFired();
        _lock();
        _maybeSettle(msg.sender);
        if (block.timestamp < firedAt + epochSeconds) revert EpochNotOver();
        if (!_parked()) revert NotParked();
        uint256 tokens = bond;
        uint256 sh = bondShares;
        bond = 0;
        bondShares = 0;
        deficit = 0;
        balanceOf[curator] += sh;
        if (tokens > 0) _send1(curator, tokens);
        emit BondReclaimed(tokens, sh);
        _unlock();
    }

    /// Settles if the epoch is over; otherwise realizes accrued fees so NAV and pro-rata payouts include them.
    /// An implicit epoch-end settle pays `settler` the keeper bounty like settle() does, so a 1-share
    /// withdraw or any deposit cannot front-run the keeper and keep the whole carry for the curator.
    function _maybeSettle(address settler) private {
        if (block.timestamp >= epochStart + epochSeconds) _settle(true, settler);
        else _realize();
    }

    /// `epochEnd`: a scheduled settlement (new epoch, rebalance count reset). Otherwise a deposit's
    /// re-baseline: same accounting, but the epoch clock and count are kept.
    /// `settler`: the external `settle()` caller, paid SETTLER_BOUNTY_BPS of the carry; zero otherwise.
    function _settle(bool epochEnd, address settler) private {
        if (epochEnd) _newEpoch();
        Start memory st = start;
        uint160 s1 = _twapSqrtPrice();
        (uint256 fg0, uint256 fg1) = _blockOpenFees();

        if (totalSupply == 0 || st.timestamp == block.timestamp) {
            if (totalSupply == 0) _resetStart(s1, fg0, fg1, 0);
            return;
        }

        // Realize fees into idle balances so NAV = idle + principal at TWAP.
        _realize();

        uint256 navNow = navAt(s1);
        (uint256 bench, uint256 gap) = _benchAt(s1, fg0, fg1);

        uint256 take;
        uint256 paid;
        uint256 navAfter = navNow;
        if (navNow >= bench) {
            if (!fired) take = _reward(navNow, navNow - bench, gap, settler);
        } else {
            uint256 tokens;
            (paid, tokens) = _payShortfall(navNow, bench - navNow);
            navAfter = navNow + tokens;
        }
        emit Settled(navNow, bench, take, paid, bondValue(), s1);

        // Fire only on a miss that leaves the bond below half the floor. NAV growth alone (price, fees,
        // carry, deposits up to capacity) can push the bond under the floor; that blocks deposits and
        // rebalances until the curator tops up, but never forfeits the bond of a curator at or above par.
        if (!fired && paid > 0 && bondValue() * 20_000 < uint256(minBondBps) * navAfter) {
            fired = true;
            firedAt = uint64(block.timestamp);
            emit Fired(bondValue(), navAfter);
            // Park passively if the price is sane now; otherwise (or if the park reverts) anyone can call rebalance later.
            try this.park() {} catch {}
        }
        // The premium is charged last, after the shortfall check: depositors end the epoch at par, then pay for it.
        if (!fired) _chargePremium(navAfter, block.timestamp - st.timestamp);
        _resetStart(s1, fg0, fg1, navAfter);
    }

    /// Excess first refills the bond up to `deficit` (as locked shares), then pays carry (free shares). The recoup
    /// is grossed up so depositors' dilution equals the deficit it clears (they alone were paid).
    function _reward(uint256 navNow, uint256 excess, uint256 gap, address settler) private returns (uint256 take) {
        uint256 recoup;
        uint256 d = deficit;
        if (d > 0) {
            // `deficit` is owed by depositor shares only. A recoup of R dilutes them by R*dep/t, so gross
            // it up: depositors repay exactly what the bond paid them, and noise around par is neutral.
            uint256 t = totalSupply;
            uint256 dep = t - _excluded();
            uint256 gross = FullMath.mulDivRoundingUp(d, t, dep);
            recoup = excess < gross ? excess : gross;
            deficit = recoup == gross ? 0 : d - FullMath.mulDiv(recoup, dep, t);
        }
        uint256 carry = _carry(excess - recoup, gap);
        take = recoup + carry;
        if (take == 0 || take >= navNow) return take;
        uint256 newShares = FullMath.mulDiv(take, totalSupply, navNow - take);
        uint256 toBond = FullMath.mulDiv(newShares, recoup, take);
        bondShares += toBond;
        uint256 carryShares = newShares - toBond;
        uint256 bounty = settler == address(0) || settler == curator
            ? 0
            : FullMath.mulDiv(carryShares, SETTLER_BOUNTY_BPS, 10_000);
        balanceOf[curator] += carryShares - bounty;
        _log(address(0), curator, newShares - bounty);
        if (bounty > 0) {
            balanceOf[settler] += bounty;
            _log(address(0), settler, bounty);
            emit SettlerPaid(settler, bounty);
        }
        totalSupply += newShares;
    }

    /// Makes depositors whole to par: burn locked bond shares first, then pay bond tokens.
    /// Bond shares and the curator's free shares absorb their own share of the miss.
    /// Returns value delivered to depositors, and the bond tokens moved into the vault.
    function _payShortfall(uint256 navNow, uint256 shortfall) private returns (uint256 paid, uint256 tokens) {
        uint256 t = totalSupply;
        uint256 b = bondShares;
        uint256 c = balanceOf[curator];
        uint256 x = b + c; // excluded: bond shares and curator free shares
        if (t == x) return (0, 0); // no depositors to make whole
        uint256 owed = FullMath.mulDiv(shortfall, t - x, t);
        if (b > 0) {
            // Burning k shares lifts the other (t-x) shares' value by (t-x)*nav*k / (t*(t-k)).
            uint256 k = FullMath.mulDiv(owed, t * t, (t - x) * navNow + owed * t);
            if (k > b) k = b;
            bondShares = b - k;
            totalSupply = t - k;
            _log(curator, address(0), k);
            paid = FullMath.mulDiv(FullMath.mulDiv(t - x, navNow, t), k, t - k);
            if (paid > owed) paid = owed;
        }
        if (owed > paid) {
            uint256 rest = owed - paid;
            uint256 t2 = totalSupply;
            uint256 x2 = bondShares + c;
            // Tokens added to NAV are shared with the excluded shares; gross up so depositors get `rest`.
            uint256 gross = x2 == 0 ? rest : FullMath.mulDiv(rest, t2, t2 - x2);
            tokens = gross < bond ? gross : bond;
            bond -= tokens; // bond tokens become vault tokens
            paid += x2 == 0 ? tokens : FullMath.mulDiv(tokens, t2 - x2, t2);
        }
        if (c > 0) {
            // The burn and the tokens lift curator free shares too: lock that lift back into bond shares,
            // so the curator's value stays c*nav/t and the bond shrinks only by what depositors got.
            uint256 keep = FullMath.mulDiv(c, navNow * totalSupply, t * (navNow + tokens));
            balanceOf[curator] = keep;
            bondShares += c - keep;
        }
        deficit += paid;
    }

    /// Floor premium: depositors pay `premiumBps` per year of their NAV for the interval since par's last baseline,
    /// into the bond. Minted as locked bond shares, sized so depositor value falls by exactly P (their claim is
    /// then "par minus the premium"). The curator's free shares are lifted by the same factor so they pay nothing
    /// (`premiumLift` tells BackedCurator that lift is a rebase, not carry). Total NAV is unchanged, and the next
    /// baseline is the post-premium NAV, so the premium is never a shortfall.
    function _chargePremium(uint256 navValue, uint256 elapsed) private {
        uint256 t = totalSupply;
        uint256 dep = t - _excluded();
        uint256 rate = premiumBps;
        if (rate == 0 || dep == 0 || navValue == 0) return;
        uint256 d = FullMath.mulDiv(navValue, dep, t);
        uint256 p = FullMath.mulDiv(d, rate * elapsed, 10_000 * 365 days);
        if (p == 0 || p >= d) return;
        uint256 add = FullMath.mulDiv(navValue, dep, d - p) - t; // new total supply = nav*dep/(d-p)
        uint256 toCurator = FullMath.mulDiv(balanceOf[curator], add, t);
        balanceOf[curator] += toCurator;
        bondShares += add - toCurator;
        totalSupply = t + add;
        premiumLift += toCurator;
        premiumEarned += p;
        _log(address(0), curator, add); // locked bond shares count as the curator's in Transfer logs
        emit PremiumPaid(p, add - toCurator);
    }

    function _resetStart(uint160 s1, uint256 fg0, uint256 fg1, uint256 navValue) private {
        start = Start(uint64(block.timestamp), s1, fg0, fg1, navValue);
        // An empty vault has no range to hold: its twin range's ticks may not exist, so it has no twin (hurdle = par).
        if (_liquidity > 0) {
            (_twinLo, _twinHi) = (_tickLower, _tickUpper);
            _snapTwin(0, 0);
        } else {
            _twinHi = _twinLo;
        }
    }

    /// Snapshots the pool's fee growth inside the twin range [_twinLo, _twinHi] as the baseline. A fresh baseline passes
    /// (0, 0): the twin has earned nothing yet. Narrowing mid-epoch passes what the old range earned so far
    /// (`_twinEarned`), which is folded into the new base: the twin keeps those fees and the narrower range earns from
    /// this point. The pool keeps no history of a range's inside growth, so the narrower range's own earlier fees cannot
    /// be recovered; the wider old range earned at least as much as the narrower one inside it would have, so this
    /// over-credits the twin and narrowing mid-epoch is never rewarded.
    function _snapTwin(uint256 e0, uint256 e1) private {
        (uint256 n0, uint256 n1) = _inside();
        unchecked {
            (_twinBase0X128, _twinBase1X128) = (n0 - e0, n1 - e1);
        }
    }

    /// The pool's fee growth inside the twin range right now.
    function _inside() private view returns (uint256, uint256) {
        return manager.getFeeGrowthInside(poolId, _twinLo, _twinHi);
    }

    /// What the twin has earned since the baseline, in inside fee growth per unit liquidity (X128).
    function _twinEarned() private view returns (uint256 e0, uint256 e1) {
        (e0, e1) = _inside();
        unchecked {
            (e0, e1) = (e0 - _twinBase0X128, e1 - _twinBase1X128);
        }
    }

    function _newEpoch() private {
        epochStart = uint64(block.timestamp);
        rebalancesThisEpoch = 0;
    }

    // ---------------------------------------------------------------------
    // Views: the math
    // ---------------------------------------------------------------------

    /// Par: the value of a full-range position worth `nav0` at s0, after moving to s1 and earning dfg per unit L.
    /// Exact: no fee cap. Wash trading that inflates dfg is bounded by the depth check (`_checkDepth`), not by
    /// clipping par (research/exact-par.md).
    function benchmark(uint256 nav0, uint160 s0, uint160 s1, uint256 dfg0X128, uint256 dfg1X128)
        public
        pure
        returns (uint256)
    {
        uint256 l = FullMath.mulDiv(nav0, Q96, 2 * uint256(s0)); // full range: V = 2 L s
        uint256 principal = FullMath.mulDiv(l, 2 * uint256(s1), Q96);
        return principal + _value(FullMath.mulDiv(l, dfg0X128, Q128), FullMath.mulDiv(l, dfg1X128, Q128), s1);
    }

    /// Wash bound. A wash trade of fee volume F earns the vault's depositors at most (their share of) L_v/L * F from
    /// par, where L_v = NAV/(2s) is the vault's full-range-equivalent liquidity and L the in-range liquidity the fee
    /// is spread over; the attacker recovers only its own liquidity's share of F, so it nets at most
    /// F*(L_v - L_3)/L, with L_3 the third-party liquidity. Capping L_v at MAX_DEPTH_BPS of L_3 makes that negative.
    /// L_3 is the pool's in-range liquidity less the vault's own (a vault in range earns the wash fees itself).
    function washBound() public view returns (uint256 vaultLiquidity, uint256 thirdPartyLiquidity) {
        uint160 s = _twapSqrtPrice();
        vaultLiquidity = FullMath.mulDiv(navAt(s), Q96, 2 * uint256(s));
        (, int24 spot,,) = manager.getSlot0(poolId);
        thirdPartyLiquidity = manager.getLiquidity(poolId);
        if (spot >= _tickLower && spot < _tickUpper) thirdPartyLiquidity -= _liquidity;
    }

    function _checkDepth() private view {
        (uint256 vl, uint256 other) = washBound();
        if (vl * 10_000 > other * MAX_DEPTH_BPS) revert PoolTooThin();
    }

    /// Bond in token1: posted tokens plus the value of locked bond shares.
    function bondValue() public view returns (uint256) {
        if (bondShares == 0) return bond;
        return bond + FullMath.mulDiv(bondShares, _navTwap(), totalSupply);
    }

    /// Uses block-open fee growth, so same-block wash swaps cannot lift par (e.g. to dodge carry on exit).
    function _benchNow(uint160 s1) private view returns (uint256, uint256) {
        (uint256 fg0, uint256 fg1) = _blockOpenFees();
        return _benchAt(s1, fg0, fg1);
    }

    /// Par, and how far the carry hurdle (the lazy twin) sits above it.
    function _benchAt(uint160 s1, uint256 fg0, uint256 fg1) private view returns (uint256 bench, uint256 gap) {
        Start memory st = start;
        uint256 d0;
        uint256 d1;
        unchecked {
            // Fee growth accumulators wrap by design.
            (d0, d1) = (fg0 - st.feeGrowth0X128, fg1 - st.feeGrowth1X128);
        }
        bench = benchmark(st.nav, st.sqrtPriceX96, s1, d0, d1);
        uint256 twin = lazyTwin(st.nav, st.sqrtPriceX96, s1, d0, d1); // pool-wide growth is only its ceiling
        gap = twin > bench ? twin - bench : 0;
    }

    /// Carry on what is left of the excess over par after the recoup, above the hurdle gap (the part of the
    /// excess a lazily held copy of the vault's own range would have earned).
    function _carry(uint256 rest, uint256 gap) private view returns (uint256) {
        return rest > gap ? FullMath.mulDiv(rest - gap, carryBps, 10_000) : 0;
    }

    /// Concentration-neutral carry hurdle. The "lazy twin" puts `nav0` into the narrowest range the vault held
    /// this epoch at s0 and never touches it: its tokens at the end price s1, plus the fees that range really earned,
    /// the pool's fee growth INSIDE [_twinLo, _twinHi] over the epoch per unit of liquidity (v9 credited the pool-wide
    /// growth, as if the twin were always in range, which no real range is; research/winning-curator.md).
    /// A range held static still never beats it (it is its own twin), so carry needs active management.
    /// `dfg` is the pool-wide growth since the baseline at the BLOCK-OPEN price of fee growth (what par reads); it is
    /// the ceiling of the twin's credit, per token. Inside growth is read live (the pool keeps no block-open copy of
    /// it), so a same-block wash can lift the credit, but never above the ceiling (v9's hurdle), and only by fees the
    /// washer pays in-range, more than the carry it can save (research/v10-design.md).
    /// Measured on a reference liquidity so it is closed form: nav0 * (V(s1) + fees) / V(s0).
    function lazyTwin(uint256 nav0, uint160 s0, uint160 s1, uint256 dfg0X128, uint256 dfg1X128)
        public
        view
        returns (uint256)
    {
        if (_twinHi == _twinLo) return 0; // no range yet
        uint160 sa = TickMath.getSqrtPriceAtTick(_twinLo);
        uint160 sb = TickMath.getSqrtPriceAtTick(_twinHi);
        uint256 v0 = _refValue(s0, sa, sb);
        if (v0 == 0) return 0; // nothing to value
        (uint256 g0, uint256 g1) = _twinEarned();
        if (g0 > dfg0X128) g0 = dfg0X128;
        if (g1 > dfg1X128) g1 = dfg1X128;
        uint256 fees = _value(FullMath.mulDiv(REF_LIQ, g0, Q128), FullMath.mulDiv(REF_LIQ, g1, Q128), s1);
        return FullMath.mulDiv(nav0, _refValue(s1, sa, sb) + fees, v0);
    }

    /// Value in token1 of REF_LIQ liquidity of [sa, sb] at price s.
    function _refValue(uint160 s, uint160 sa, uint160 sb) private pure returns (uint256) {
        (uint256 a0, uint256 a1) = LiquidityAmounts.getAmountsForLiquidity(s, sa, sb, REF_LIQ);
        return _value(a0, a1, s);
    }

    /// Vault NAV in token1 at sqrt price `s` (excludes bond and unrealized fees).
    /// Values the position's token amounts at TWAP as if the price were TWAP (not spot); whether that over- or
    /// undervalues it depends on the position's composition. It matters only at settlement and crystallization.
    function navAt(uint160 s) public view returns (uint256) {
        (uint256 a0, uint256 a1) = LiquidityAmounts.getAmountsForLiquidity(
            s, TickMath.getSqrtPriceAtTick(_tickLower), TickMath.getSqrtPriceAtTick(_tickUpper), _liquidity
        );
        return _value(_idle0() + a0, _idle1() + a1, s);
    }

    /// Approximate quote for deposit(shares, …) at the current state: pro-rata idle balances plus the same
    /// fraction of the position at spot, rounded up (+2 wei per token: the pool and LiquidityAmounts round in opposite directions). Excludes
    /// unrealized fees and any pending settlement; pass max0/max1 with some slack.
    function previewDeposit(uint256 shares) external view returns (uint256 amount0, uint256 amount1) {
        uint256 t = totalSupply;
        amount0 = FullMath.mulDivRoundingUp(_idle0(), shares, t);
        amount1 = FullMath.mulDivRoundingUp(_idle1(), shares, t);
        (uint256 p0, uint256 p1) = _positionAmounts(uint128(FullMath.mulDivRoundingUp(_liquidity, shares, t)));
        if (p0 + p1 > 0) (amount0, amount1) = (amount0 + p0 + 2, amount1 + p1 + 2);
    }

    /// Approximate payout of withdraw(shares) at the current state, before any carry `crystallize` takes
    /// and excluding unrealized fees (both move it by a fraction of a bp).
    function previewWithdraw(uint256 shares) external view returns (uint256 amount0, uint256 amount1) {
        uint256 t = totalSupply;
        (uint256 p0, uint256 p1) = _positionAmounts(uint128(FullMath.mulDiv(_liquidity, shares, t)));
        amount0 = FullMath.mulDiv(_idle0(), shares, t) + p0;
        amount1 = FullMath.mulDiv(_idle1(), shares, t) + p1;
    }

    function _positionAmounts(uint128 liq) private view returns (uint256, uint256) {
        (uint160 sp,,,) = manager.getSlot0(poolId);
        return LiquidityAmounts.getAmountsForLiquidity(
            sp, TickMath.getSqrtPriceAtTick(_tickLower), TickMath.getSqrtPriceAtTick(_tickUpper), liq
        );
    }

    function nav() external view returns (uint256) {
        return _navTwap();
    }

    function position() external view returns (int24, int24, uint128) {
        return (_tickLower, _tickUpper, _liquidity);
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    function _value(uint256 a0, uint256 a1, uint160 s) private pure returns (uint256) {
        return FullMath.mulDiv(FullMath.mulDiv(a0, s, Q96), s, Q96) + a1;
    }

    /// token0 held idle. Native: the ETH balance less the msg.value of an in-flight deposit (not yet owned).
    function _idle0() private view returns (uint256) {
        if (!_isNative()) return token0.balanceOf(address(this));
        uint256 pending;
        assembly ("memory-safe") {
            pending := tload(PENDING_SLOT)
        }
        return address(this).balance - pending;
    }

    /// True when currency0 is native ETH (one immutable read, shared by every caller).
    function _isNative() private view returns (bool) {
        return _native;
    }

    /// Native deposits only: lock out reentry and park msg.value outside the vault's own holdings until the
    /// amounts are known. An ERC20 vault takes no ETH.
    function _enterEth() private {
        _lock();
        if (!_isNative()) {
            if (msg.value != 0) revert EthMismatch();
            return;
        }
        assembly ("memory-safe") {
            tstore(PENDING_SLOT, callvalue())
        }
    }

    function _blockOpenFees() private view returns (uint256, uint256) {
        return oracle.referenceFeeGrowth(poolId);
    }

    /// Collects accrued fees into idle balances (a zero-liquidity modify).
    function _realize() private {
        if (_liquidity > 0) _modify(_tickLower, _tickUpper, 0);
    }

    function _navTwap() private view returns (uint256) {
        return navAt(_twapSqrtPrice());
    }

    function _onlySelf() private view {
        if (msg.sender != address(this)) revert OnlySelf();
    }

    function _onlyCurator() private view {
        if (msg.sender != curator) revert NotCurator();
    }

    function _send1(address to, uint256 amount) private {
        require(token1.transfer(to, amount), "T1");
    }

    /// One transient reentrancy guard for every state-changing external entry point (ERC20 and native vaults).
    /// Self-calls (settleForWithdraw, crystallize, park) and the PoolManager callback run inside it.
    function _lock() private {
        uint256 locked;
        assembly ("memory-safe") {
            locked := tload(LOCK_SLOT)
        }
        if (locked != 0) revert Reentrant();
        assembly ("memory-safe") {
            tstore(LOCK_SLOT, 1)
        }
    }

    function _unlock() private {
        assembly ("memory-safe") {
            tstore(LOCK_SLOT, 0)
        }
    }

    /// Every change of `balanceOf` or `totalSupply` is logged as an ERC20 Transfer (a mint is from address(0)).
    /// Locked bond shares are the curator's: Transfer logs count them in the curator's balance, so for the curator
    /// (log balance) = balanceOf + bondShares, and for everyone else (log balance) = balanceOf. The 1000 dead shares
    /// minted to address(0) at the first deposit are not logged.
    function _log(address from, address to, uint256 amount) private {
        emit Transfer(from, to, amount);
    }

    /// Once the deposit's token0 amount is final: only the excess stays outside the vault's holdings.
    function _holdExcessEth(uint256 amount0) private {
        if (!_isNative()) return;
        if (amount0 > msg.value) revert EthMismatch();
        uint256 excess = msg.value - amount0;
        assembly ("memory-safe") {
            tstore(PENDING_SLOT, excess)
        }
    }

    /// Refund the excess (the last external call, still under the guard), then release the guard.
    function _exitEth() private {
        if (_isNative()) {
            uint256 excess;
            assembly ("memory-safe") {
                excess := tload(PENDING_SLOT)
                tstore(PENDING_SLOT, 0)
            }
            if (excess > 0) _pay0(msg.sender, excess);
        }
        _unlock();
    }

    /// Pays token0 out: ETH by call (no gas cap, so contract wallets work; the caller has finished its
    /// state updates), ERC20 by transfer.
    function _pay0(address to, uint256 amount) private {
        if (_isNative()) {
            (bool ok,) = to.call{value: amount}("");
            if (!ok) revert EthTransferFailed();
        } else {
            require(token0.transfer(to, amount), "T0");
        }
    }

    /// Native vaults take ETH only from the PoolManager (take on a liquidity or swap delta).
    receive() external payable {
        if (!_isNative() || msg.sender != address(manager)) revert EthMismatch();
    }

    function _idle1() private view returns (uint256) {
        return token1.balanceOf(address(this)) - bond;
    }

    function _twapSqrtPrice() private view returns (uint160) {
        return TickMath.getSqrtPriceAtTick(oracle.twapTick(poolId));
    }

    /// Spot, the block-open reference tick and the TWAP must all agree within maxTickDeviation, so no
    /// rebalance trades while spot is pushed within the block or while the TWAP lags a fast move.
    function _checkedTwapSqrtPrice() private view returns (uint160) {
        int24 twap = oracle.twapTick(poolId);
        int24 ref = oracle.referenceTick(poolId);
        (, int24 spot,,) = manager.getSlot0(poolId);
        if (!_near(spot, twap) || !_near(spot, ref) || !_near(ref, twap)) revert PriceDeviation();
        return TickMath.getSqrtPriceAtTick(twap);
    }

    function _near(int24 a, int24 b) private view returns (bool) {
        int24 d = a - b;
        return d <= maxTickDeviation && d >= -maxTickDeviation;
    }

    /// Gate for a bonded curator's rebalance (`fast`): spot, block-open tick and the 10-min TWAP agree
    /// within maxTickDeviation, and the 10-min TWAP is within MAX_REBALANCES_PER_EPOCH x maxTickDeviation
    /// of the 30-min one. The swap itself stays within maxTickDeviation of the 30-min TWAP too
    /// (see _swapToRatio): while the 30-min TWAP lags, the curator can re-range but swaps less.
    /// Parks of a fired vault (no live bond behind them) use the strict gate: the 30-min TWAP in place of
    /// the 10-min one. Returns the gate's TWAP tick, which bounds the swap.
    function _checkedRebalanceTick(bool fast) private view returns (int24 twap) {
        int24 t30 = oracle.twapTick(poolId);
        twap = fast ? oracle.consult(poolId, REBALANCE_TWAP_WINDOW) : t30;
        int24 ref = oracle.referenceTick(poolId);
        (, int24 spot,,) = manager.getSlot0(poolId);
        int24 d = twap - t30;
        int24 lim = int24(uint24(MAX_REBALANCES_PER_EPOCH)) * maxTickDeviation;
        if (!_near(spot, twap) || !_near(spot, ref) || !_near(ref, twap) || d > lim || d < -lim) {
            revert PriceDeviation();
        }
    }

    /// One PoolManager unlock: remove the old position, swap to the new range's ratio, add the new
    /// position. The three deltas net inside the manager (flash accounting); only the final balance of
    /// each currency is settled or taken, so a rebalance moves at most one transfer per token.
    function _redeploy(int24 tickLower, int24 tickUpper) private {
        int24 twap = _checkedRebalanceTick(!fired);
        // Narrowing mid-epoch is leverage, not skill: the lazy twin follows it back to the epoch start (see `_setTwin`).
        bool narrow = _twinHi == _twinLo || tickUpper - tickLower < _twinHi - _twinLo;
        uint256 e0;
        uint256 e1;
        if (narrow && _twinHi != _twinLo) (e0, e1) = _twinEarned(); // read before the old ticks can clear
        if (narrow) (_twinLo, _twinHi) = (tickLower, tickUpper); // the unlock pins whatever twin it finds
        uint128 liq =
            abi.decode(manager.unlock(abi.encode(uint8(2), abi.encode(tickLower, tickUpper, twap))), (uint128));
        (_tickLower, _tickUpper, _liquidity) = (tickLower, tickUpper, liq);
        if (narrow) {
            if (liq > 0) _snapTwin(e0, e1);
            else _twinHi = _twinLo;
        }
        emit Rebalanced(tickLower, tickUpper, liq);
    }

    /// The body of `_redeploy`, run inside the unlock. `n0`/`n1` accumulate what the vault is owed (positive)
    /// or owes (negative) so far; the vault's own idle balances are untouched until the final resolve.
    function _rebalanceInUnlock(int24 tickLower, int24 tickUpper, int24 twap) private returns (uint128 liq) {
        int256 n0;
        int256 n1;
        BalanceDelta bd;
        {
            // Keep the twin's ticks alive while the vault's own range is not the twin: pin exactly the twin (as it will
            // be after this rebalance) unless the new range is the twin, and drop any stale pin. The pin goes up before
            // the old position comes down, so a tick the position was the last holder of never clears.
            (int24 tl, int24 th) = (_twinLo, _twinHi);
            if (tl == tickLower && th == tickUpper) (tl, th) = (0, 0);
            if (_pinLo != tl || _pinHi != th) {
                if (_pinHi != _pinLo) (n0, n1) = _lm(_pinLo, _pinHi, -1, SALT_PIN, n0, n1);
                if (th != tl) (n0, n1) = _lm(tl, th, 1, SALT_PIN, n0, n1);
                (_pinLo, _pinHi) = (tl, th);
            }
        }
        if (_liquidity > 0) (n0, n1) = _lm(_tickLower, _tickUpper, -int256(uint256(_liquidity)), SALT, n0, n1);
        uint160 sa = TickMath.getSqrtPriceAtTick(tickLower);
        uint160 sb = TickMath.getSqrtPriceAtTick(tickUpper);
        {
            (uint256 amountIn, bool zeroForOne, uint160 limit) =
                _planSwap(sa, sb, twap, _idle0() + uint256(n0), _idle1() + uint256(n1));
            if (amountIn > 0) {
                bd = manager.swap(
                    poolKey, IPoolManager.SwapParams(zeroForOne, -SafeCast.toInt256(amountIn), limit), ""
                );
                n0 += bd.amount0();
                n1 += bd.amount1();
            }
        }
        (uint160 spot,,,) = manager.getSlot0(poolId);
        liq = LiquidityAmounts.getLiquidityForAmounts(
            spot, sa, sb, uint256(int256(_idle0()) + n0), uint256(int256(_idle1()) + n1)
        );
        if (liq > 0) (n0, n1) = _lm(tickLower, tickUpper, int256(uint256(liq)), SALT, n0, n1);
        _resolve(poolKey.currency0, SafeCast.toInt128(n0), address(this));
        _resolve(poolKey.currency1, SafeCast.toInt128(n1), address(this));
    }

    /// One modifyLiquidity; returns the running deltas (n0, n1) plus its own.
    function _lm(int24 lo, int24 hi, int256 d, bytes32 salt, int256 n0, int256 n1) private returns (int256, int256) {
        (BalanceDelta bd,) =
            manager.modifyLiquidity(poolKey, IPoolManager.ModifyLiquidityParams(lo, hi, d, salt), "");
        return (n0 + bd.amount0(), n1 + bd.amount1());
    }

    /// The swap that takes balances (a0, a1) to the token ratio the range needs at spot; amountIn == 0: no swap
    /// (any unswapped remainder stays idle).
    function _planSwap(uint160 sa, uint160 sb, int24 twap, uint256 a0, uint256 a1)
        private
        view
        returns (uint256 amountIn, bool zeroForOne, uint160 limit)
    {
        (uint160 sp,,,) = manager.getSlot0(poolId);
        (uint256 u0, uint256 u1) = LiquidityAmounts.getAmountsForLiquidity(sp, sa, sb, 1e27);
        uint256 total = _value(a0, a1, sp);
        uint256 perL = _value(u0, u1, sp);
        if (total == 0 || perL == 0) return (0, false, 0);
        uint256 target0 = FullMath.mulDiv(u0, total, perL);
        zeroForOne = a0 > target0;
        amountIn = zeroForOne ? a0 - target0 : _value(target0 - a0, 0, sp);
        if (amountIn == 0 || _value(zeroForOne ? amountIn : 0, zeroForOne ? 0 : amountIn, sp) * 1000 < total) {
            return (0, false, 0);
        }
        bool ok;
        (limit, ok) = _swapLimit(twap, zeroForOne, sp);
        if (!ok) amountIn = 0;
    }

    /// The price limit is the intersection of referenceTick, gate TWAP and 30-min TWAP, each +- maxTickDeviation
    /// (no swap if empty). Within maxTickDeviation of the gate TWAP, the block-open tick AND the 30-min valuation
    /// TWAP, so the swap price is never more than maxTickDeviation from the price NAV is marked at
    /// (keeps MAX_REBALANCES_PER_EPOCH x maxTickDeviation <= minBondBps meaningful for fast rebalances).
    function _swapLimit(int24 twap, bool zeroForOne, uint160 sp) private view returns (uint160 limit, bool ok) {
        int24 ref = oracle.referenceTick(poolId);
        int24 t30 = oracle.twapTick(poolId);
        (int24 hi, int24 lo) = twap > ref ? (twap, ref) : (ref, twap);
        if (t30 > hi) hi = t30;
        if (t30 < lo) lo = t30;
        if (hi - lo > 2 * maxTickDeviation) return (0, false); // bands do not overlap: re-range without swapping
        limit = TickMath.getSqrtPriceAtTick(zeroForOne ? hi - maxTickDeviation : lo + maxTickDeviation);
        ok = zeroForOne ? limit < sp : limit > sp; // else already at the impact bound
    }

    /// Returns tokens received (positive) by the vault; reverts if it would have to pay more than it holds.
    function _modify(int24 tickLower, int24 tickUpper, int256 delta) private returns (int256 d0, int256 d1) {
        return _modify(tickLower, tickUpper, delta, address(this));
    }

    /// `payer` settles what the vault owes (an in-kind depositor pays its liquidity directly).
    function _modify(int24 tickLower, int24 tickUpper, int256 delta, address payer)
        private
        returns (int256 d0, int256 d1)
    {
        BalanceDelta bd = abi.decode(
            manager.unlock(abi.encode(uint8(0), abi.encode(tickLower, tickUpper, delta, payer))), (BalanceDelta)
        );
        return (bd.amount0(), bd.amount1());
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory) {
        require(msg.sender == address(manager), "PM");
        (uint8 action, bytes memory payload) = abi.decode(data, (uint8, bytes));
        BalanceDelta bd;
        address payer = address(this);
        if (action == 0) {
            int24 tickLower;
            int24 tickUpper;
            int256 delta;
            (tickLower, tickUpper, delta, payer) = abi.decode(payload, (int24, int24, int256, address));
            (bd,) = manager.modifyLiquidity(
                poolKey, IPoolManager.ModifyLiquidityParams(tickLower, tickUpper, delta, SALT), ""
            );
        } else {
            // action 2: the whole rebalance, settled once inside _rebalanceInUnlock
            (int24 tickLower, int24 tickUpper, int24 twap) = abi.decode(payload, (int24, int24, int24));
            return abi.encode(_rebalanceInUnlock(tickLower, tickUpper, twap));
        }
        _resolve(poolKey.currency0, bd.amount0(), payer);
        _resolve(poolKey.currency1, bd.amount1(), payer);
        return abi.encode(bd);
    }

    function _resolve(Currency c, int128 amount, address payer) private {
        if (amount > 0) {
            manager.take(c, address(this), uint128(amount));
        } else if (amount < 0) {
            if (c.isAddressZero()) {
                // Native: the PoolManager credits the value sent with settle (the payer's ETH is already here).
                manager.settle{value: uint128(-amount)}();
                return;
            }
            manager.sync(c);
            IERC20Minimal t = IERC20Minimal(Currency.unwrap(c));
            require(
                payer == address(this)
                    ? t.transfer(address(manager), uint128(-amount))
                    : t.transferFrom(payer, address(manager), uint128(-amount)),
                "PAY"
            );
            manager.settle();
        }
    }
}
