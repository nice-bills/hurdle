// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {PoolKey} from "v4-core/src/types/PoolKey.sol";
import {FullMath} from "v4-core/src/libraries/FullMath.sol";
import {IERC20Minimal} from "v4-core/src/interfaces/external/IERC20Minimal.sol";
import {IHurdleVault} from "../IHurdleVault.sol";

/// The parts of HurdleVault / HurdleVaultFactory a backed curator reads (not in the frozen IHurdleVault).
interface IBackedVaultV10 is IHurdleVault {
    function bondValue() external view returns (uint256);
    function premiumBps() external view returns (uint16);
    function premiumLift() external view returns (uint256);
    function bondShares() external view returns (uint256);
    function nav() external view returns (uint256);
    function token0() external view returns (address);
    function token1() external view returns (address);
}

interface IBackedVaultFactoryV10 {
    function create(PoolKey calldata key, uint16 carryBps, uint16 minBondBps, int24 maxTickDeviation, uint32 epochSeconds, uint16 premiumBps)
        external
        returns (address vault);
}

/// "Back a curator": a contract that IS a HurdleVault's curator, so anyone can stake behind the bond.
///
/// HurdleVault's curator is immutable and only the curator can `postBond`, so the vault is created BY this contract
/// (its constructor calls the live HurdleVaultFactory, which makes `msg.sender` the curator): no vault-address
/// chicken-and-egg, no vault change, and the vault is in the live factory's `isVault` registry like any other.
///
/// - Backers `back(amount)`: token1 goes into `vault.postBond`, in exchange for transferable backing tokens (hBACK)
///   priced at the backers' share of the bond (1:1 for the first backer, fair value after: a late backer after a
///   loss gets more tokens per token1, after a gain fewer). The bond is locked until the curator is fired and the vault
///   is parked (`reclaim()` then `redeem()`), so the exit while the vault is live is selling the backing token: it is a
///   plain ERC20 that can trade on any market, which makes its price a market price on this curator's skill.
/// - Shortfall: the vault pays depositors out of its bond (tokens, then locked bond shares), so `bondValue()`
///   shrinks and every backing token's claim on it shrinks pro rata. Nothing to do here.
/// - Carry: the vault mints free shares to its curator (this contract). Anything above what is already accounted is
///   new carry: `operatorCutBps` of it to the operator, the rest to backing-token holders through a reward-per-token
///   accumulator that updates on every mint, burn and transfer. Bond shares are not carry: while the vault is live
///   they are locked inside the vault (`bondShares`, not in `balanceOf[curator]`), and the shares `reclaimBond`
///   releases are recorded separately (`returnedShares`) and belong to `redeem`, never to carry.
/// - The vault never lets its curator send shares, so carry is paid out by `vault.withdraw` to the underlying tokens.
/// - The operator picks ranges (rebalance, firstDeposit) and nothing else: it has no function that moves the bond,
///   carry or returned funds. `minBondBps` top-ups now come from anyone: a backer's `back()` can reopen deposits.
contract BackedCuratorV10 {
    // ---------------------------------------------------------------------
    // ERC20 (the backing token, "hBACK")
    // ---------------------------------------------------------------------
    string public name;
    string public constant symbol = "hBACK";
    /// Same decimals as token1, so the first backer's 1:1 mint reads like the amount they backed.
    uint8 public immutable decimals;
    uint256 public totalSupply;
    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);

    // ---------------------------------------------------------------------
    // Config
    // ---------------------------------------------------------------------
    IBackedVaultV10 public immutable vault;
    IERC20Minimal public immutable token1;
    /// address(0) when the vault's currency0 is native ETH.
    address public immutable token0;
    /// Share of carry paid to the operator, in bps, at most 50%.
    uint16 public immutable operatorCutBps;
    address public operator;
    address public pendingOperator;
    /// Cumulative token1 ever backed through `back()` (principal, not marked to market).
    uint256 public totalBacked;

    // ---------------------------------------------------------------------
    // Carry accounting. Claims are "units" of the carry pool: a unit is worth carryShares / carryUnits vault
    // shares, so a loss of carry shares (the vault locking some into the bond on a shortfall) shrinks every claim
    // pro rata and the sum of claims can never exceed the shares held.
    // ---------------------------------------------------------------------
    uint256 internal constant PREC = 1e36;
    /// Vault shares held as carry as of the last sync (vault.balanceOf(this) - returnedShares).
    uint256 public carryShares;
    /// vault.premiumLift() as of the last sync: free shares the vault minted to rebase this curator for the floor
    /// premium (value unchanged, so not carry: they add shares to the pool without adding units).
    uint256 public liftSeen;
    /// Outstanding claims on carryShares: operator units + backers' accrued units (accumulated and settled).
    uint256 public carryUnits;
    uint256 public operatorUnits;
    /// Backers' units per backing token, scaled by PREC.
    uint256 public accPerToken;
    mapping(address => uint256) internal paidAcc;
    mapping(address => uint256) internal owedUnits;

    // ---------------------------------------------------------------------
    // After firing
    // ---------------------------------------------------------------------
    bool public reclaimed;
    /// Bond shares released by reclaimBond, held here for redeem (not carry).
    uint256 public returnedShares;
    /// token1 released by reclaimBond, held here for redeem.
    uint256 public returnedTokens;

    uint256 private _guard = 1;

    event Backed(address indexed backer, uint256 amount, uint256 tokens);
    event CarryClaimed(address indexed account, uint256 shares, uint256 amount0, uint256 amount1);
    event Redeemed(address indexed account, uint256 tokens, uint256 amount0, uint256 amount1);
    event Reclaimed(uint256 tokens, uint256 shares);
    event OperatorTransferStarted(address indexed from, address indexed to);
    event OperatorTransferred(address indexed from, address indexed to);

    error NotOperator();
    error NotPendingOperator();
    error VaultFired();
    error NotReclaimed();
    error AlreadyReclaimed();
    error ZeroAmount();
    error BondWiped();
    error NothingToClaim();
    error BadReceiver();
    error Reentrant();
    error TransferFailed();

    modifier onlyOperator() {
        if (msg.sender != operator) revert NotOperator();
        _;
    }

    modifier nonReentrant() {
        if (_guard != 1) revert Reentrant();
        _guard = 2;
        _;
        _guard = 1;
    }

    /// Creates the vault through `factory` (the live HurdleVaultFactory), as its curator.
    constructor(
        IBackedVaultFactoryV10 factory,
        PoolKey memory key,
        uint16 carryBps,
        uint16 minBondBps,
        int24 maxTickDeviation,
        uint32 epochSeconds,
        uint16 premiumBps,
        address operator_,
        uint16 operatorCutBps_,
        string memory name_
    ) {
        require(operatorCutBps_ <= 5000, "CUT");
        IBackedVaultV10 v = IBackedVaultV10(factory.create(key, carryBps, minBondBps, maxTickDeviation, epochSeconds, premiumBps));
        require(v.curator() == address(this), "CURATOR");
        vault = v;
        token0 = v.token0();
        IERC20Minimal t1 = IERC20Minimal(v.token1());
        token1 = t1;
        decimals = _decimalsOf(address(t1));
        operator = operator_;
        operatorCutBps = operatorCutBps_;
        name = name_;
    }

    /// Only the vault pays ETH here (withdraw on a native-ETH vault); it is forwarded in the same call.
    receive() external payable {
        if (msg.sender != address(vault)) revert BadReceiver();
    }

    // ---------------------------------------------------------------------
    // Backing
    // ---------------------------------------------------------------------

    /// Post `amount` token1 into the vault's bond for backing tokens at fair value. Settles the vault first if its
    /// epoch is over, so the price sees any shortfall already owed. Reverts once the curator is fired.
    function back(uint256 amount) external nonReentrant returns (uint256 tokens) {
        if (amount == 0) revert ZeroAmount();
        if (vault.fired()) revert VaultFired();
        _trySettle();
        if (vault.fired()) revert VaultFired();
        _sync();
        _accrue(msg.sender);

        uint256 supply = totalSupply;
        if (supply == 0) {
            tokens = amount;
        } else {
            uint256 bv = bondValue();
            if (bv == 0) revert BondWiped();
            tokens = FullMath.mulDiv(amount, supply, bv); // rounds down: in favour of existing backers
        }
        if (tokens == 0) revert ZeroAmount();

        if (!token1.transferFrom(msg.sender, address(this), amount)) revert TransferFailed();
        token1.approve(address(vault), amount);
        vault.postBond(amount);
        totalBacked += amount;
        _mint(msg.sender, tokens);
        emit Backed(msg.sender, amount, tokens);
    }

    // ---------------------------------------------------------------------
    // Carry
    // ---------------------------------------------------------------------

    /// Claim the caller's accrued carry (and, for the operator, the operator cut) as the vault's underlying tokens.
    function claimCarry() external nonReentrant returns (uint256 amount0, uint256 amount1) {
        _trySettle();
        _sync();
        _accrue(msg.sender);
        uint256 units = owedUnits[msg.sender];
        owedUnits[msg.sender] = 0;
        if (msg.sender == operator) {
            units += operatorUnits;
            operatorUnits = 0;
        }
        if (units == 0 || carryUnits == 0) revert NothingToClaim();
        uint256 shares = FullMath.mulDiv(units, carryShares, carryUnits); // rounds down
        carryUnits -= units;
        carryShares -= shares;
        if (shares == 0) revert NothingToClaim();
        (amount0, amount1) = _withdrawAndPay(shares, 0, msg.sender);
        emit CarryClaimed(msg.sender, shares, amount0, amount1);
    }

    /// Vault shares `account` could claim now (including carry the vault has minted but this contract has not
    /// yet synced). For the operator this includes the operator cut.
    function pendingCarryShares(address account) public view returns (uint256) {
        (uint256 cur, uint256 u, uint256 opU, uint256 bU) = _preview();
        uint256 acc = accPerToken;
        if (bU > 0 && totalSupply > 0) acc += FullMath.mulDiv(bU, PREC, totalSupply);
        uint256 units = owedUnits[account] + FullMath.mulDiv(balanceOf[account], acc - paidAcc[account], PREC);
        if (account == operator) units += operatorUnits + opU;
        uint256 cu = carryUnits + u;
        if (units == 0 || cu == 0) return 0;
        return FullMath.mulDiv(units, cur, cu);
    }

    /// `pendingCarryShares` valued in token1 at the vault's TWAP NAV (what the app shows).
    function pendingCarry(address account) external view returns (uint256) {
        return _sharesValue(pendingCarryShares(account));
    }

    // ---------------------------------------------------------------------
    // After firing
    // ---------------------------------------------------------------------

    /// Anyone, once the vault allows it (fired, parked, an epoch after firing): take back what is left of the bond.
    function reclaim() external nonReentrant {
        if (reclaimed) revert AlreadyReclaimed();
        _sync(); // everything above carryShares from here on is returned bond, not carry
        uint256 shBefore = vault.balanceOf(address(this));
        uint256 tokBefore = token1.balanceOf(address(this));
        vault.reclaimBond(); // reverts NotFired / EpochNotOver / NotParked
        reclaimed = true;
        returnedShares = vault.balanceOf(address(this)) - shBefore;
        returnedTokens = token1.balanceOf(address(this)) - tokBefore;
        emit Reclaimed(returnedTokens, returnedShares);
    }

    /// Burn backing tokens for the pro-rata share of the returned token1 and bond shares (paid as underlying tokens).
    function redeem(uint256 tokens) external nonReentrant returns (uint256 amount0, uint256 amount1) {
        if (!reclaimed) revert NotReclaimed();
        if (tokens == 0) revert ZeroAmount();
        _sync();
        _accrue(msg.sender);
        uint256 supply = totalSupply;
        uint256 tokOut = FullMath.mulDiv(returnedTokens, tokens, supply); // rounds down
        uint256 shOut = FullMath.mulDiv(returnedShares, tokens, supply);
        returnedTokens -= tokOut;
        returnedShares -= shOut;
        _burn(msg.sender, tokens);
        (amount0, amount1) = _withdrawAndPay(shOut, tokOut, msg.sender);
        emit Redeemed(msg.sender, tokens, amount0, amount1);
    }

    // ---------------------------------------------------------------------
    // Operator: forwards range calls, nothing else
    // ---------------------------------------------------------------------

    function rebalance(int24 tickLower, int24 tickUpper) external onlyOperator nonReentrant {
        vault.rebalance(tickLower, tickUpper);
    }

    function rebalance(int24 tickLower, int24 tickUpper, uint16 maxIdleBps) external onlyOperator nonReentrant {
        vault.rebalance(tickLower, tickUpper, maxIdleBps);
    }

    /// The vault's curator-only first deposit, funded by the operator (token0/token1 pulled from the operator, or
    /// `msg.value` for native ETH), shares to `receiver`. The receiver cannot be this contract: those shares
    /// would be read as carry.
    function firstDeposit(uint256 amount0, uint256 amount1, address receiver)
        external
        payable
        onlyOperator
        nonReentrant
        returns (uint256 shares)
    {
        if (receiver == address(this)) revert BadReceiver();
        uint256 ethBefore = address(this).balance - msg.value;
        if (amount0 > 0 && token0 != address(0)) {
            if (!IERC20Minimal(token0).transferFrom(msg.sender, address(this), amount0)) revert TransferFailed();
            IERC20Minimal(token0).approve(address(vault), amount0);
        }
        if (amount1 > 0) {
            if (!token1.transferFrom(msg.sender, address(this), amount1)) revert TransferFailed();
            token1.approve(address(vault), amount1);
        }
        shares = vault.firstDeposit{value: msg.value}(amount0, amount1, receiver);
        if (token0 != address(0)) IERC20Minimal(token0).approve(address(vault), 0);
        token1.approve(address(vault), 0);
        uint256 refund = address(this).balance - ethBefore;
        if (refund > 0) _sendEth(msg.sender, refund);
    }

    /// Two-step. `address(0)` renounces at once (a passive backer pool: the operator cut then goes to backers, and
    /// anything the operator had accrued is handed to backers too).
    function transferOperator(address to) external onlyOperator {
        if (to == address(0)) {
            _sync();
            if (operatorUnits > 0 && totalSupply > 0) {
                accPerToken += FullMath.mulDiv(operatorUnits, PREC, totalSupply);
                operatorUnits = 0;
            }
            emit OperatorTransferred(operator, address(0));
            operator = address(0);
            pendingOperator = address(0);
            return;
        }
        pendingOperator = to;
        emit OperatorTransferStarted(operator, to);
    }

    function acceptOperator() external {
        if (msg.sender != pendingOperator || msg.sender == address(0)) revert NotPendingOperator();
        emit OperatorTransferred(operator, msg.sender);
        operator = msg.sender;
        pendingOperator = address(0);
    }

    // ---------------------------------------------------------------------
    // Views for the app
    // ---------------------------------------------------------------------

    /// What all backing tokens are worth in token1: the vault's bond (tokens plus locked bond shares at TWAP) plus,
    /// after `reclaim`, the returned tokens and shares still held here. Excludes carry (tracked per account).
    function bondValue() public view returns (uint256) {
        return vault.bondValue() + returnedTokens + _sharesValue(returnedShares);
    }

    /// Floor premium the vault's depositors currently pay into the bond, as bps per year of the bond's value:
    /// premiumBps x depositor NAV / bond. What backers earn from the premium alone (before carry, and before any
    /// shortfall it pays for). 0 with no bond.
    function premiumYieldBps() external view returns (uint256) {
        uint256 bv = bondValue();
        uint256 t = vault.totalSupply();
        if (bv == 0 || t == 0) return 0;
        uint256 dep = t - vault.bondShares() - vault.balanceOf(address(this));
        return FullMath.mulDiv(FullMath.mulDiv(vault.nav(), dep, t), vault.premiumBps(), bv);
    }

    /// token1 per one whole backing token (10**decimals units); 1.0 at the first backer, shrinks on shortfall.
    function bondPerToken() external view returns (uint256) {
        uint256 s = totalSupply;
        if (s == 0) return 10 ** decimals;
        return FullMath.mulDiv(bondValue(), 10 ** decimals, s);
    }

    /// Backing tokens a backer would get today for `amount` token1.
    function previewBack(uint256 amount) external view returns (uint256) {
        uint256 s = totalSupply;
        if (s == 0) return amount;
        uint256 bv = bondValue();
        return bv == 0 ? 0 : FullMath.mulDiv(amount, s, bv);
    }

    // ---------------------------------------------------------------------
    // ERC20
    // ---------------------------------------------------------------------

    function approve(address spender, uint256 amount) external returns (bool) {
        allowance[msg.sender][spender] = amount;
        emit Approval(msg.sender, spender, amount);
        return true;
    }

    function transfer(address to, uint256 amount) external nonReentrant returns (bool) {
        _transfer(msg.sender, to, amount);
        return true;
    }

    function transferFrom(address from, address to, uint256 amount) external nonReentrant returns (bool) {
        uint256 a = allowance[from][msg.sender];
        if (a != type(uint256).max) allowance[from][msg.sender] = a - amount;
        _transfer(from, to, amount);
        return true;
    }

    function _transfer(address from, address to, uint256 amount) private {
        if (to == address(0) || to == address(this)) revert BadReceiver();
        _sync();
        _accrue(from);
        _accrue(to);
        balanceOf[from] -= amount;
        balanceOf[to] += amount;
        emit Transfer(from, to, amount);
    }

    function _mint(address to, uint256 amount) private {
        totalSupply += amount;
        balanceOf[to] += amount;
        emit Transfer(address(0), to, amount);
    }

    function _burn(address from, uint256 amount) private {
        balanceOf[from] -= amount;
        totalSupply -= amount;
        emit Transfer(from, address(0), amount);
    }

    // ---------------------------------------------------------------------
    // Internals
    // ---------------------------------------------------------------------

    /// New carry = vault shares held beyond what is accounted (returned bond shares excluded). A drop (the vault
    /// locked some curator shares into the bond on a shortfall) just lowers carryShares: every unit is worth less.
    function _sync() internal {
        (uint256 cur, uint256 u, uint256 opU, uint256 bU) = _preview();
        carryShares = cur;
        liftSeen = vault.premiumLift();
        if (u == 0) return;
        carryUnits += u;
        operatorUnits += opU;
        if (bU > 0) accPerToken += FullMath.mulDiv(bU, PREC, totalSupply);
    }

    /// (current carry shares, new units, of which operator, of which backers). Mirrors _sync without writing.
    function _preview() internal view returns (uint256 cur, uint256 u, uint256 opU, uint256 bU) {
        cur = vault.balanceOf(address(this)) - returnedShares;
        uint256 last = carryShares + (vault.premiumLift() - liftSeen);
        if (cur <= last) return (cur, 0, 0, 0);
        uint256 d = cur - last;
        u = (last == 0 || carryUnits == 0) ? d : FullMath.mulDiv(d, carryUnits, last);
        uint256 supply = totalSupply;
        if (supply == 0) {
            opU = u; // nobody to share with
        } else if (operator != address(0)) {
            opU = FullMath.mulDiv(u, operatorCutBps, 10_000); // rounds down: backers get the dust
        }
        bU = u - opU;
    }

    function _accrue(address account) internal {
        uint256 acc = accPerToken;
        uint256 b = balanceOf[account];
        if (b > 0) owedUnits[account] += FullMath.mulDiv(b, acc - paidAcc[account], PREC);
        paidAcc[account] = acc;
    }

    /// Settle the vault if its epoch is over (so a pending shortfall or carry is booked before we price or claim).
    /// This contract is the curator, so the vault pays it no settler bounty: the carry stays in the pool.
    function _trySettle() internal {
        try vault.settle() {} catch {}
    }

    function _sharesValue(uint256 shares) internal view returns (uint256) {
        if (shares == 0) return 0;
        uint256 t = vault.totalSupply();
        return t == 0 ? 0 : FullMath.mulDiv(shares, vault.nav(), t);
    }

    /// Withdraw `shares` from the vault (if any) and pay the underlying plus `extraToken1` to `to`.
    function _withdrawAndPay(uint256 shares, uint256 extraToken1, address to) internal returns (uint256 a0, uint256 a1) {
        if (shares > 0) (a0, a1) = vault.withdraw(shares);
        a1 += extraToken1;
        if (a1 > 0 && !token1.transfer(to, a1)) revert TransferFailed();
        if (a0 > 0) {
            if (token0 == address(0)) _sendEth(to, a0);
            else if (!IERC20Minimal(token0).transfer(to, a0)) revert TransferFailed();
        }
    }

    function _sendEth(address to, uint256 amount) private {
        (bool ok,) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function _decimalsOf(address t) private view returns (uint8) {
        (bool ok, bytes memory r) = t.staticcall(abi.encodeWithSignature("decimals()"));
        if (ok && r.length >= 32) {
            uint256 d = abi.decode(r, (uint256));
            if (d <= 36) return uint8(d);
        }
        return 18;
    }
}

/// Creates BackedCurators (each creating its own vault through the live HurdleVaultFactory) and keeps a registry the
/// app and indexers read: `isBacked(curator)`.
contract BackedCuratorFactoryV10 {
    IBackedVaultFactoryV10 public immutable vaultFactory;
    mapping(address => bool) public isBacked;

    event BackedCuratorCreated(address indexed backed, address indexed vault, address indexed operator, address creator);

    constructor(IBackedVaultFactoryV10 _vaultFactory) {
        vaultFactory = _vaultFactory;
    }

    function create(
        PoolKey calldata key,
        uint16 carryBps,
        uint16 minBondBps,
        int24 maxTickDeviation,
        uint32 epochSeconds,
        uint16 premiumBps,
        address operator,
        uint16 operatorCutBps,
        string calldata name
    ) external returns (BackedCuratorV10 backed) {
        backed = new BackedCuratorV10(
            vaultFactory, key, carryBps, minBondBps, maxTickDeviation, epochSeconds, premiumBps, operator, operatorCutBps, name
        );
        isBacked[address(backed)] = true;
        emit BackedCuratorCreated(address(backed), address(backed.vault()), operator, msg.sender);
    }
}
