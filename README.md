# Hurdle

[![test](https://github.com/nice-bills/hurdle/actions/workflows/test.yml/badge.svg)](https://github.com/nice-bills/hurdle/actions/workflows/test.yml)

**Across three 30-day windows (ETH −27%, +30%, flat), 66% of active LP capital on Uniswap v3 ETH/USDC ended worse than a passive full-range position (2,151 positions).** By count it is 60% (63–65% in the two trending months, 41% in the flat one). Evidence, method and caveats: [research/lp-vs-par.md](research/lp-vs-par.md).

## Why

Concentrated liquidity pays only if the LP picks the range and the moment. Most LPs who tried lost to doing nothing, and curated vaults ask depositors to trust the curator's own track record. There is no onchain number that says "you would have done at least this well by just holding the pool".

## What

**Portable alpha for curated liquidity.** A Uniswap v4 hook and vault where an LP curator guarantees depositors at least the return of a passive full-range LP ("par"), pays any shortfall from a posted bond, and keeps a 20% carry on returns above it (v8: above its own lazy twin as well, so concentration alone earns no carry, see [v8](#v8-concentration-neutral-carry)). The pool computes par itself (a closed form over `sqrtPrice` and `feeGrowthGlobal`), so there is no oracle and no self-reported performance. A curator whose bond runs out is fired and the vault parks passive.

## Proof

- **Real swaps, two weeks** (Oct 31 and Nov 7, ETH/USDC 0.05%): depositors were never below par at any of 166 hourly settlements (details in [Results on real swaps](#results-on-real-swaps)). The default `forge test` suite also pins the claims (hookless pools are washable, donations blocked, fail-safe, sandwiches).
- **Real flow, live:** 2h20m of real mainnet swaps replayed through the live testnet pool; Chaser beat par and earned carry in every full epoch ([research/live-replay.md](research/live-replay.md)). The v7 contracts have a model audit with runnable PoCs ([research/audit-v7.md](research/audit-v7.md), `test/audit/AuditV7PoC.t.sol`).
- **Live proof (v7):** a fresh wallet deposited ETH into both native vaults and mWETH/mUSDC into both ERC20 vaults, sent shares to a second fresh address, and both withdrew; a v7 Reckless vault missed par, paid its whole bond, was fired and parked full range by the Render keeper, and the curator called `reclaimBond`. Every tx with its Blockscout link: [research/v7-outsider-and-firing.md](research/v7-outsider-and-firing.md).
- **On-chain par matches an exact offchain computation** to within 0.001 bp at every settlement.
- **The curator's side is costly and says so:** a 5% bond earned about +2 to +10% of itself per week in four calm weeks and lost about 93% in a −14% week ([curator economics](#what-a-curator-earns-on-its-bond)).

## Try it

- **App (Unichain Sepolia testnet dApp):** https://hurdle-app.onrender.com (connect a wallet, mint test tokens, deposit, settle, run a vault, swap; developer docs at [/integrate](https://hurdle-app.onrender.com/integrate)). Indexer and 24/7 keeper: [health](https://hurdle-worker.onrender.com/healthz).
- **Static replay demo:** https://nice-bills.github.io/hurdle/ ([range week](https://nice-bills.github.io/hurdle/?s=range-week#play), [ETH −14% week](https://nice-bills.github.io/hurdle/?s=down-week#play)).
- **Hackathon:** UHI11, theme Active Management and Curated Liquidity. Pitch and design log: [IDEA.md](IDEA.md).

## How it works

- **Par, onchain, in closed form.** For a full-range position of liquidity L between two snapshots:
  `value1 = L·(2·s1 + dfg0·P1 + dfg1)`, where `s = sqrtPrice`, `P = s²` and `dfg` is the
  `feeGrowthGlobal` delta. It is path-independent, so the swap path pays nothing for it.
  Derivation: [research/benchmark-math.md](research/benchmark-math.md). The formula matches a real v4
  full-range position to ~2.5e-18 of capital ([research/phase2-harness.md](research/phase2-harness.md)),
  and on the real-swap replay the on-chain par matches an exact offchain computation (same fee cap) to
  within 0.001 bp at every hourly settlement, both weeks (e2e gate: 0.01 bp)
  (`python3 data/par_check.py data/weeks/2026-10-31.csv demo/out/range-week.csv --twap`).
- **Manipulation-resistant price.** `HurdleHook` (flags `afterInitialize | beforeSwap | beforeDonate`)
  writes a tick accumulator in `beforeSwap`, before the price moves, so same-block manipulation has zero
  weight. All NAV and par valuations use the TWAP, which reverts until the pool has 10 minutes of
  history. Donations are blocked (they would inflate par). Overhead is ~40k gas on the first swap of each block in steady state (~12k TWAP write + ~28k block-open fee-growth snapshot); later swaps in the same block skip both writes (`test_gasSecondSwapInBlockHasNoOverhead`: ~3k gas, state untouched)
  ([research/phase3-twap.md](research/phase3-twap.md)).
- **Par is fee-capped and wash-proof within a block.** `benchmark(..., elapsed)` credits at most `maxFeeAprBps` APR
  of the epoch's starting NAV in fees (80% on the 0.05% tier it was calibrated on; scaled linearly by the pool's fee tier, see Limits), scaled by the real time elapsed since the epoch started (so a late settlement widens the cap; see Limits), and the vault reads fee growth as of the block's first swap
  (`HurdleHook.referenceFeeGrowth`), so same-block wash swaps cannot move par at all.
- **Settlement** (`HurdleVault.settle`, once per epoch):
  - beat par: the excess first refills the bond up to past shortfalls, then the curator earns
    `carryBps` of the rest as new shares;
  - miss par: the bond pays depositors up to par;
  - a miss that leaves the bond below half of `minBondBps` of NAV: the curator is fired, the vault swaps
    to 50/50 and parks full range. Beating par never fires a curator.
  - bond below `minBondBps` of NAV without such a miss (NAV grew): deposits and curator rebalances are
    blocked until the curator tops up with `postBond`.
- **Deposits** are in kind, in the first 5 minutes of an epoch (`DEPOSIT_WINDOW`): the curator makes the
  first deposit (`firstDeposit(amount0, amount1, receiver)`, valued at TWAP, shares to `receiver`) to
  start the vault; later ones are `deposit(shares, max0, max1)`, paying exactly what `withdraw(shares)`
  pays out, so no price is used (`previewDeposit` quotes it, up to uncollected-fee drift: pass 1 bp of slack in `max0`/`max1`; `testFuzz_previewDepositWithinFeeDrift`). A deposit first re-baselines
  par to its block (settling the gap so far, same epoch clock), so a newcomer neither pays for nor
  collects earlier performance. Deposits also need spot, block-open price and TWAP to agree, and no
  unrecouped bond payout (`deficit` ≤ 1 bp of the depositors' NAV), so a newcomer never repays
  compensation that went to others. A fired vault takes deposits only while it is parked full range
  (`NotParked` otherwise), since an unparked fired vault holds the fired curator's range with no bond. The curator can clear `deficit` at any time by posting fresh bond (`postBond` pays it down
  first), so one bad epoch does not close the vault until the curator beats par again.
- **Rebalances** (curator only, max 4 per epoch, bond at or above the floor) revert `PriceDeviation`
  unless spot, the block-open price and the **10-minute** TWAP are within `maxTickDeviation` (50 ticks)
  of each other and the 10- and 30-minute TWAPs agree within 4 × that; the swap is bounded by all three
  (block-open, 10-min, 30-min ± 50 ticks), so a fast re-range after a real move never trades far from
  the price NAV is marked at. `rebalance(lo, hi, maxIdleBps)` reverts `RebalanceIncomplete` (keeping the
  slot) if a front-run left more than `maxIdleBps` of NAV unswapped.
- **Keepers are paid.** `settle()` is permissionless; a third party calling it on schedule gets 5% of
  that epoch's carry (`SETTLER_BOUNTY_BPS`, minted out of the curator's carry, never from depositors). A
  `deposit` or `withdraw` that happens to settle a finished epoch pays the same bounty to its caller, so a
  1-share withdraw cannot front-run the keeper and keep the whole carry.
- **After firing**, anyone can finish the park (uncounted calls, strict 30-minute gate); one epoch after
  the park the curator can `reclaimBond()` what is left, since the parked vault holds exactly the
  passive position par describes.
- **Factory.** `HurdleVaultFactory` only creates vaults on pools whose hook is on its allowlist of oracle hooks
  (the canonical `HurdleHook`, plus any hook that inherits `HurdleOracle`; fixed in the constructor, no owner),
  and records them in `isVault`, so depositors check one flag instead of the pool's hook. The factory reads the
  vault's creation code from two data contracts (the vault is too big to embed) and its constructor checks
  `keccak256(code0 ++ code1)` against an expected hash, published as `vaultCodeHash`: `isVault` implies that exact
  bytecode.
- **Native ETH.** A pool whose currency0 is native ETH (`address(0)`) works: `deposit` / `firstDeposit` are
  payable (the excess `msg.value` is refunded), withdrawals pay ETH out last, and the PoolManager flow uses
  `settle{value}` / `take`. v4 sorts native ETH first, so the bond and NAV currency (currency1) is always an ERC20:
  the bond is never ETH. A vault takes ETH only from the PoolManager, and the deposit's `msg.value` is kept out of
  NAV while the deposit runs (transient storage).
- **Reentrancy.** One transient guard covers every state-changing entry point (`deposit`, `firstDeposit`,
  `withdraw`, `settle`, `rebalance`, `postBond`, `reclaimBond`, `transfer`, `transferFrom`) in both ERC20 and
  native vaults, and `deposit` / `withdraw` update `totalSupply` incrementally instead of writing back a cached
  value. A token with a transfer hook cannot re-enter a vault (`test/audit/AuditV7PoC.t.sol`).
- **ERC20 shares.** Shares are ERC20 (`transfer`, `approve`, `transferFrom`, `Transfer` events), moving between
  depositors only: transfers from or to the curator, `address(0)` or the vault revert, so `deficit` and the
  excluded-share math (bond shares and the curator's free shares) are untouched by any transfer. A holder that buys
  shares on a secondary market inherits that share's pending recoup and carry; do not price shares at NAV per share
  while `deficit > 0` or the vault is ahead of par. `decimals()` is 18 although shares are minted in token1 value
  units.
- **Single-unlock rebalance.** Remove, swap and add run inside one PoolManager `unlock` and net there; only the
  final balance of each currency is settled or taken.
- **Capacity:** deposits are capped at `bond / minBondBps`.
- **Deficit is owed by depositor shares only.** A shortfall is paid to depositors, not to the locked bond
  shares or the curator's own free shares, so a recoup is grossed up to dilute depositors by exactly the
  `deficit` it clears, and the deposit gate, `crystallize` and withdrawals all measure `deficit` against
  depositor shares. A miss followed by an equal beat is therefore neutral between curator and depositors
  (audit 3, finding A). The curator's own withdrawals neither take nor forgive any `deficit`.
- **Withdrawals** take the withdrawer's pro-rata share of `deficit` (of depositor shares) with them
  (recouped if ahead of par, forgiven otherwise), so the remaining holders' per-share charge never grows.

**Why a hooked, fresh pool.** Par is only as honest as the fee growth it reads. On a pool without the hook, the only
source is the live `feeGrowthGlobal`, which anyone can raise inside one block with a wash round trip, so par (and the
bond payout it drives) is washable; with the hook, the vault reads the block-open snapshot, which same-block swaps cannot
move (`test_hooklessPoolParIsWashable`). A snapshot has to be written from the pool's first swap, and the TWAP needs the
pool's whole history, so an existing pool cannot be retrofitted with a hook: the vault runs on a new pool whose hook is on
the factory's allowlist (the v7 factory allows the v6 `HurdleHook`; a hook that inherits `HurdleOracle` can be added to a new factory).

## v8: concentration-neutral carry

**The critique:** par is per unit of capital, so a narrow static range (leveraged liquidity) beats par in a calm market with zero skill, and a v7 curator took 20% carry for that leverage (the `test/FeeCapAttack.t.sol` in-range vault earns +36% of NAV against par's 0.44%, about 82x).

**v8 keeps the depositor floor and changes only the carry.** Shortfall against plain par is still paid from the bond. Carry is `carryBps` of the excess over `max(par, lazy twin)`, where the lazy twin is the narrowest range the vault held this epoch, put in at the epoch start and never touched, credited with the pool's whole fee growth (an upper bound of what any static range can earn). A range held static can therefore never beat it. It reads the same block-open fee growth and TWAP as par, so a same-block wash or donation cannot move it. Math, the three candidates and why this one: [research/concentration-neutral-carry.md](research/concentration-neutral-carry.md).

On the two real replay weeks (bond paid and depositor-vs-par unchanged), carry as % of starting capital: Patient (static ±10%) 0.406% → 0.012% and 0.056% → 0.027%; Chaser (re-centres ±2%) 0.689% → 0.261% and 0.222% → 0.083%.

| Claim | Test |
|---|---|
| A static narrow range in a calm in-range market beats par by more than 1% but earns no carry; depositors at or above par | `test_staticNarrowRangeEarnsNoCarry`, `testFuzz_staticRangeNeverEarnsCarry` |
| The `FeeCapAttack` +36% vault earns no leverage carry | `test_attack_inRangeVaultIsNotDrained` |
| A curator who re-ranges ahead of a move beats par and its twin and earns carry on the excess over the hurdle | `test_skilledRebalancingEarnsCarry` |
| A shortfall against par is still paid from the bond; between par and the twin nobody is paid | `test_shortfallVsParStillPaidFromBond`, `test_aboveParBelowTwinPaysNothing` |
| Narrowing right after a settle earns nothing (the twin follows the narrowest range) | `test_narrowingAfterSettleEarnsNoCarry` |
| A same-block wash cannot move the hurdle or lower the carry; donations are blocked | `test_sameBlockWashCannotMoveHurdle`, `test_washBeforeSettleDoesNotLowerCarry`, `test_donationCannotRaiseTheTwin` |
| The twin is the start NAV with no move and no fees; no range yet means no twin | `test_twinIsStartNavWithoutMoveOrFees`, `test_noRangeNoTwin` |
| The existing guarantees (deficit and recoup, firing, parking, bond, settler bounty) | the v7 suites, unchanged apart from how they earn carry (`_skilledEpoch`) |

**Live (Unichain Sepolia, next to v7):** factory [`0xB356Fdf6EAc09Df48EB0D6eB0b36cE0ECBbf38CA`](https://unichain-sepolia.blockscout.com/address/0xB356Fdf6EAc09Df48EB0D6eB0b36cE0ECBbf38CA) (verified; same hook, same mWETH/mUSDC pool) and a demo Anchor vault, a static ±120 tick range, [`0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8`](https://unichain-sepolia.blockscout.com/address/0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8) (verified). Transactions: [research/concentration-neutral-carry.md](research/concentration-neutral-carry.md#deployment-unichain-sepolia). The v7 vaults and factory are untouched. The app creates new vaults on v8.

## Back a curator (underwriter market)

Anyone can stake behind a curator's bond. `src/BackedCurator.sol` is a contract that IS the vault's curator (the vault is unchanged and the curator stays `immutable`): its constructor creates the vault through the live `HurdleVaultFactory`, so the vault address is known at once and the vault is in that factory's `isVault` registry. `BackedCuratorFactory.create` deploys one per vault.

- Backers `back(amount)` token1 into `vault.postBond` for transferable hBACK tokens (1:1 first, fair value after). The bond is locked until firing, so the exit while live is selling hBACK on any market: its price is a market price on the curator's skill.
- Shortfall shrinks the bond, so bond per token falls pro rata. Carry arrives as vault shares to the contract: `operatorCutBps` to the operator, the rest to hBACK holders by a reward-per-token accumulator. New carry = vault shares held beyond what is accounted; bond shares sit in `bondShares`, not in the curator's balance, and `reclaimBond` returns are tracked apart.
- The vault never lets its curator send shares, so carry and redemptions are paid by `vault.withdraw` as underlying tokens. After firing anyone calls `reclaim()`, then backers `redeem`.
- The operator only picks ranges (`rebalance`, `firstDeposit`); it cannot move bond, carry or returned funds. `minBondBps` top-ups now come from anyone.

| Claim | Test |
|---|---|
| The BackedCurator is the vault's curator, created through the unchanged factory | `test_createsVaultAsCurator` |
| First backer mints 1:1 and the bond lands in the vault | `test_firstBackerOneToOne`, `test_secondBackerAtParIsOneToOne` |
| A late backer after a loss gets more tokens, and nobody is diluted | `test_lateBackerAfterLoss` |
| A late backer after a gain gets fewer tokens | `test_lateBackerAfterGain` |
| Carry splits operator cut / pro rata and is paid as underlying | `test_carrySplit` |
| A transfer mid-period keeps accrual correct | `test_transferMidPeriodKeepsAccrual` |
| Carry never moves the bond price | `test_carryDoesNotMovePrice` |
| Shortfall lowers bond per token | `test_shortfallReducesBondPerToken` |
| A shortfall after carry shrinks claims with the shares held, never above assets | `test_carryHaircutAfterShortfallStaysSolvent` |
| Firing, reclaim, redeem pays everyone pro rata and empties the contract | `test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties` |
| Backing a fired vault reverts | `test_cannotBackAfterFiring` |
| Non-operators cannot rebalance or deposit | `test_nonOperatorCannotRebalance` |
| The operator cannot extract backer funds | `test_operatorCannotExtractBackerFunds` |
| Two-step operator transfer; no operator is a passive pool | `test_twoStepOperatorTransfer`, `test_passivePoolNoOperator` |
| A backer's top-up reopens deposits and rebalances | `test_backerTopUpReopens` |
| Sum of claims never exceeds assets (invariants) | `test/invariant/BackedCuratorInvariant.t.sol` |

Status: contracts, tests, app (Back tab, create option, badge) and `script/DeployBacked.s.sol` are in. The Unichain Sepolia deploy is not done yet: see [research/backed-curator.md](research/backed-curator.md).

## ParHistory: par as a public oracle

`src/ParHistory.sol` is a standalone contract (no change to the hook or the vaults) that records par, the passive
full-range LP benchmark, so anyone can read its return over any window. A lending market can use it as a "what would
a passive LP have earned" reference, an LP manager as a hurdle, an index as a component.

- `poke(key)` / `pokeMany(keys)` are permissionless. Each writes a checkpoint (time, TWAP tick, block-open fee growth,
  par index) into a ring of 1,008 per pool, at most one per 10 minutes per pool. One contract serves every pool: state is keyed by pool id.
- Par is computed exactly as `HurdleVault.benchmark` does (fee credit capped by tier), from the hook's TWAP and its
  block-open fee growth, so a same-block wash swap cannot move a checkpoint (`test_sameBlockWashIsNoOp`).
- `parIndexAt(id, t)`: par index in WAD (1e18 at the pool's first checkpoint), linear between checkpoints, held flat after the newest, reverts before the oldest kept one.
- `parReturn(id, from, to)`: par's return in bps (signed), the ratio of two interpolated indices; windows compose.
- `parReturnExact(id, from, to)`: the vault's own formula between the checkpoints at or before `from` and `to`. For a vault epoch's start and end it equals the par the vault settles against (`test_matchesVaultParOverAnEpoch`).
- `staleness(id)`, `latest(id)`, `checkpointAt(id, i)`, `length(id)`: check how fresh the data is before relying on it. A gap (nobody poked) is only interpolated, never invented.

Unichain Sepolia (1301): **`0x5Ca099eE3d5e80CF0371d1C504AbC23e7661bffb`**
([Blockscout, verified](https://unichain-sepolia.blockscout.com/address/0x5Ca099eE3d5e80CF0371d1C504AbC23e7661bffb?tab=contract)),
tracking the v6 hook's two pools: the mWETH/mUSDC pool `0x1126ea98fd28aa188ac9e3a9438f9df5a83e1815760cd18d1a9f45c709bceebe`
and the native ETH/mUSDC pool `0x0bb0c4d196734a7b06588992d9bca1b22739207c79e43dff6c20b3d571c41411`. The keeper pokes both in one `pokeMany` transaction.

```bash
PH=0x5Ca099eE3d5e80CF0371d1C504AbC23e7661bffb
POOL=0x0bb0c4d196734a7b06588992d9bca1b22739207c79e43dff6c20b3d571c41411   # native ETH / mUSDC
T0=1795994534   # the first checkpoint (a window may not start before the oldest kept one)
NOW=$(date +%s)
cast call $PH "parReturn(bytes32,uint256,uint256)(int256)" $POOL $T0 $NOW --rpc-url https://sepolia.unichain.org   # bps
cast call $PH "parIndexAt(bytes32,uint256)(uint256)" $POOL $NOW --rpc-url https://sepolia.unichain.org            # WAD
cast call $PH "staleness(bytes32)(uint256)" $POOL --rpc-url https://sepolia.unichain.org                         # seconds since the last poke
```

Read on 2026-11-29 (two checkpoints, 10 minutes apart): the native pool's par index was `1000001268233949542`
(par +0.013 bp, so `parReturn` rounds to 0 bps) and the mWETH/mUSDC pool's `999950941657710408` (par -0.49 bp, `-1`).
`parReturn` is in whole bps; read `parIndexAt` at both ends for more precision on short windows.

## Results on real swaps

Every swap of two real weeks of mainnet ETH/USDC (Uniswap v3, 0.05%) replayed through the hook and two
vaults with hourly settlement (`test/Replay.t.sol`). Patient holds ±10%; Chaser re-centers ±2% whenever
price leaves its range (the strategy most curators lose with), and tops up its bond if refused for being
under the floor. Values in USD; "vs par" is the gap in points of starting capital (as in the UI).

| Week | Vault | Strategy vs par | Depositor vs par | Bond paid (gross) | Carry | Fired |
|---|---|---|---|---|---|---|
| Range (Oct 31 – Nov 6) | Patient | +1.92% | +1.56% | 2.63% | 0.40% | no |
| | Chaser | +0.65% | +2.57% | 8.83% | 0.69% | no |
| ETH −14% (Nov 7 – 13) | Patient | −3.93% | +0.10% | 8.77% | 0.05% | day 6.2 |
| | Chaser | −2.04% | +0.48% | 9.91% | 0.19% | no (1 top-up) |

Depositors are never below par at any of the 166 hourly settlements, in either week (minimum depositor/par
1.00004 over both weeks). Numbers moved slightly with the audit 3 accounting fix (deficit owed by depositor
shares only): depositor-vs-par by at most 0.01 point, carry up by 0.01–0.08 point (the curator's recoup now
repays depositors' deficit only), the bond paid and fire day unchanged. On-chain par
matches an independent offchain computation within 0.001 bp at every settlement (e2e gate: 0.01 bp)
(`data/par_check.py --twap`); the fee cap never binds on these two weeks. "Bond paid" is gross: misses are paid per epoch
and later excess refills the bond before any carry.

## What a curator earns on its bond

Same replays, in fractions of starting capital. The curator posts a 5% bond; "net" is carry plus the change in the bond (shortfalls spend it, later excess refills it); the last column is net divided by the bond at risk, for one week. Five weeks and ten vault-weeks, method and every row in [research/curator-economics.md](research/curator-economics.md).

| Replay | Vault | Carry | Bond change | Net | Net / bond (week) | Carry / bond, annualised |
|---|---|---|---|---|---|---|
| Range (Oct 31, ETH −0.3%) | Patient | +0.41% | +0.05% | +0.46% | +9% | +426% |
| | Chaser | +0.69% | −2.50% | −1.81% | −36% | +723% |
| ETH −14% (Nov 7) | Patient | +0.06% | −4.72% | −4.67% | −93% (fired) | +59% |
| | Chaser (1.06% top-up) | +0.22% | −2.87% | −2.65% | −44% | +192% |
| Three other weeks (Oct 10, 17, 24) | Patient | +0.20 to +0.47% | −0.09 to 0% | +0.12 to +0.48% | +2 to +10% | +211 to +495% |
| | Chaser | +0.10 to +0.80% | −4.97 to −0.48% | −4.31 to +0.31% | −86 to +6% | +101 to +834% |

Carry alone looks large because it is small money on a small base; the net column is the honest one. A patient curator nets a positive return in four of five weeks and loses most of its bond in the crash week, so it breaks even only if such weeks are rarer than about 1 in 17. A tight chaser loses bond in four of five weeks. The bond is the price of the guarantee, not free.

## Unichain Sepolia (1301)

**Live v7 (deployed 2026-11-29, block 69105118), next to v6:** native ETH vaults, ERC20 shares, oracle-hook factory. Same hook and mocks as v6; its own factory and a native ETH / mUSDC pool. Full output: `script/out/deploy-1301-v7.json`.

| Contract | Address |
|---|---|
| HurdleVaultFactory v7 (allowlist: the v6 hook) | [`0xB4164bc332414dC3842A4D3752Af4218F094Fc30`](https://sepolia.uniscan.xyz/address/0xB4164bc332414dC3842A4D3752Af4218F094Fc30) (verified; code hash `0x7674a39f…25b1bb`) |
| Vault code data contracts | `0x9B097468BbfC00c34e6E217308510fc7f58F9C64` / `0x633f7c7A4516A035Df2F88C23626318321e9b4A0` |
| Native ETH / mUSDC pool id | `0x0bb0c4d196734a7b06588992d9bca1b22739207c79e43dff6c20b3d571c41411` (currency0 = address(0), fee 500, spacing 10, v6 hook) |
| Patient (ETH, ±10%, native) | [`0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF`](https://sepolia.uniscan.xyz/address/0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF) |
| Chaser (ETH, ±2%, native) | [`0x1a8aF87967abdB94137Da74030702e6b9Ef8aD29`](https://sepolia.uniscan.xyz/address/0x1a8aF87967abdB94137Da74030702e6b9Ef8aD29) |
| Patient (mWETH/mUSDC, ±10%, ERC20 shares) | [`0x7854b8dEf4707c7969ABB2070D8E42418d43171f`](https://sepolia.uniscan.xyz/address/0x7854b8dEf4707c7969ABB2070D8E42418d43171f) |
| Chaser (mWETH/mUSDC, ±2%, ERC20 shares) | [`0x7e8e237f230Eee3AC762A8EbeD1B98B497eF3db9`](https://sepolia.uniscan.xyz/address/0x7e8e237f230Eee3AC762A8EbeD1B98B497eF3db9) |

Native vaults: `firstDeposit` / `deposit` take ETH as `msg.value` (the app sends it); bond, NAV and shares are in mUSDC. Bond 10%, carry 20%, min bond 2%, epoch 1 h, same as v6 Patient / Chaser. Seeded with 0.0004 ETH per native vault, 1 mWETH per ERC20 vault, 0.0205 ETH of full-range depth in the native pool. First live v7 settle: [`0xf3715c71…`](https://sepolia.uniscan.xyz/tx/0xf3715c7195cbaf724e23c098d10c2f0582c7e6d31abb7330d42b68b56dd89efc) (keeper, ERC20 Patient v7, 2026-11-29 14:07 UTC). Since 2026-11-29 the keeper also runs round trips and arbitrage on the native pool (sized to its depth, `*_native` actions), and the native pool depth was topped up with `script/AddNativeDepth.s.sol` (about 0.045 ETH of full-range liquidity in total). Native vaults still hold only about $2 each, so their carry is dust; the ERC20 Chaser v7 beat par at all of its first five settles, about 0.3 mUSDC of carry each.

**v6 (deployed 2026-11-26, block 68869576), still running:**

| Contract | Address |
|---|---|
| HurdleHook | [`0x7deB3F0A5218a7eD540EC55D8fbe1d59060E10A0`](https://sepolia.uniscan.xyz/address/0x7deB3F0A5218a7eD540EC55D8fbe1d59060E10A0) |
| HurdleVaultFactory | [`0xC39f0C0979dc16d26Af834bcadcc81d6638A74A3`](https://sepolia.uniscan.xyz/address/0xC39f0C0979dc16d26Af834bcadcc81d6638A74A3) |
| Patient vault (±10%) | [`0x22e97BDB1E4B29033b729B0B7B6D59B56C9d095B`](https://sepolia.uniscan.xyz/address/0x22e97BDB1E4B29033b729B0B7B6D59B56C9d095B) |
| Chaser vault (±2%) | [`0xaCd6a6228D29a099BA269B2b3d39745b24C3fD24`](https://sepolia.uniscan.xyz/address/0xaCd6a6228D29a099BA269B2b3d39745b24C3fD24) |
| Reckless vault (±1%, 2.5% bond, built to get fired) | [`0x45ADcEcE45Cade3f8850019fAcf34ed99D0DF82D`](https://sepolia.uniscan.xyz/address/0x45ADcEcE45Cade3f8850019fAcf34ed99D0DF82D) |
| mWETH (currency0) | `0x2B9e6d4312673e34d8df5fa239dfb4da89c8324F` |
| mUSDC (currency1, bond / NAV token) | `0xd256e8097Eda8785449Fc50BA2d15357b72b3bac` |
| Liquidity / swap routers | `0x13f75772a65Ef4eBD8Ae855D1C05c38F0d14199D` / `0xae190c96b3E1369f4610831CC2f033A57F9741B7` |
| Depositor (holds the vault shares; not the curator, so the bond covers it) | `0xE1cCCD969F34E0f7d435CeA96C63c4d78E95aD03` |

Three vaults, created through the factory (`isVault` true); factory deployed at block 68869576. Full output: `script/out/deploy-1301.json`.
**Token order (same as v5, flipped from v4):** the mocks sort so currency0 is mWETH and currency1 is mUSDC (`wethIs0 = true`). The bond, NAV, par and vault shares are all in token1, so in v5/v6 they are mUSDC (6 decimals); in v4 they were mWETH. The app, worker and keeper read the order from the deployment (no hard-coded order).
The app, worker and keeper (the Render worker, plus `script/Keeper.s.sol` for scripted moves) run against v6 and v7 (v7 vaults are listed in `deployment-1301.json` under `v7`; synthetic flow and arbitrage run on both the v6 pool and the native pool) (the keeper's arbitrage target tick comes from `keeperTargetTick` in `app/shared/deployment-1301.json`: -196800, the post-move tick, for both pools). The curator bot only re-centres Patient and Chaser: Reckless is deliberately unmanaged so it gets fired.

**v6 live story (2026-11-26, all UTC, testnet, synthetic flow):**
- 19:42:58, block 68869750: a scripted swap moved the price by −555 ticks (about −5.4%), to tick −196800 ([tx `0x402b94…`](https://sepolia.uniscan.xyz/tx/0x402b945d81e588353cca92c34cb009ab4defa46b5d9d2c2f52ca48637a3d8974)). The keeper then held spot at that target.
- 20:41 settle: Reckless (±1%, out of range) missed par by 144.9 mUSDC; its bond paid, and it was `Fired` and parked full range in the same transaction ([tx `0xdf4810…`](https://sepolia.uniscan.xyz/tx/0xdf4810ad8b49326d66bbe131f4b769f8bff84c7d16d9130b077f10b1c0df25ae)); `rebalance(0,0)` now reverts `AlreadyParked`.
- Patient and Chaser missed too; their bonds paid 50.3 and 102.9 mUSDC. The curator bot repaid both deficits (`postBond`) at about 20:50:41 ([Patient](https://sepolia.uniscan.xyz/tx/0xfc720161e75786a3a1c390a2b23d4b385115ed47c197b1dba7b839b78285d0f4), [Chaser](https://sepolia.uniscan.xyz/tx/0xd6b8eeb8c638dcee234a8f30fe7f5b86aa82c32a560f15fb010c3dfcaf62c030)). That was after the 300 s deposit window, so the worker now checks deficits every 60 s and right after each settle.
- ~21:00: Chaser was re-centred (it had been out of range since 19:42; the bot's single strict `rebalance(.., 200)` kept reverting `RebalanceIncomplete`). Done by hand in two steps, `rebalance(c−200, c+200, 10000)` then `(…, 200)`; the bot now does the same two steps.
- From 22:42 every hourly settle beat par: Chaser's curator kept ~0.35 mUSDC carry per hour, Patient's ~0.07, depositors ended above par, and the keeper was paid its settler bounty (`SettlerPaid`) each time ([Chaser settle 01:45 UTC](https://sepolia.uniscan.xyz/address/0xaCd6a6228D29a099BA269B2b3d39745b24C3fD24#events)). This is the reward side running live, with no human input.
- Carry has shown live: v6 spent its first epochs out of range, then the keeper's flow (raised to 2 mWETH per round trip) let the in-range Chaser earn carry every hour (lines above). Under replayed real flow (2h20m of 2026-11-07 swaps sent through the live pool, [research/live-replay.md](research/live-replay.md)) Chaser beat par in both fully covered epochs with 0.54 mUSDC of carry each, and Patient missed one epoch (bond paid 1.63 mUSDC) and beat the next. The offline replays on real swap data remain the main evidence.

**History (details and addresses: [research/deploy.md](research/deploy.md#deployment-history), `script/out/deploy-1301-v*.json`):**
- v5 (2026-11-26, factory `0x77d21c4464290826651583eF6cF43dC1018d9e74`): a scripted −593-tick move at 15:00 fired Reckless at the 15:58 settle; Patient and Chaser paid 50 / 40 mUSDC and were refilled. Kept read-only in the app.
- v4 (2026-11-22): a +544-tick move fired Reckless at the 16:39 settle (missed by 2.4% of NAV); the curator reopened Patient and Chaser deposits with `postBond`. Pool depth added with `script/AddDepth.s.sol` so the park could finish. mWETH was the bond token.
- v3 (2026-11-21): two −9.5% legs fired Patient v3 at the 11:02 settle on 2026-11-22; its 5% bond did not cover two 9.5% drops on the thin pool (depositors ended 0.77% below par: the guarantee is par while the bond lasts).
- Earlier audit-fix and pre-audit deployments are superseded; addresses are in research/deploy.md.

## Layout

| Path | What |
|---|---|
| `src/HurdleHook.sol` | v4 hook: TWAP observations, block-open reference tick, donate block |
| `src/HurdleVault.sol` | curator vault: settlement, bond, carry (above max(par, lazy twin) since v8), fire rule |
| `src/HurdleVaultFactory.sol` | creates vaults only on allowlisted oracle-hook pools; `isVault` registry; pins the vault code hash |
| `src/HurdleVaultCode.sol` | publishes the vault creation code as two data contracts for the factory |
| `src/HurdleOracle.sol` | the oracle as an inheritable base hook (any v4 hook can carry the benchmark); `src/examples/HurdleDynamicFeeHook.sol` is a dynamic-fee example |
| `src/BackedCurator.sol` | underwriter market: a contract that is a vault's curator, hBACK backing token, carry accumulator, `BackedCuratorFactory` |
| `src/ParHistory.sol` | par as a public oracle: permissionless checkpoints of the passive-LP benchmark, `parReturn` / `parIndexAt` reads |
| `test/` | unit tests, v2/v3/v4 feature tests, audit regression tests (`test/audit/`), stateful invariants (`test/invariant/`), benchmark harness vs real v4 accounting, real-swap replay |
| `data/` | five weeks of real ETH/USDC swaps (Uniswap v3 mainnet) + Python reference (`par_check.py`) |
| `demo/` | replay → JSON (`build_json.py`) and the chart UI (`ui/`) |
| `script/` | Unichain Sepolia deploy, two steps: `DeployHurdleHook.s.sol` (hook, mocks, routers, pool), `DeployVaults.s.sol` (vaults, 10+ min later) ([research/deploy.md](research/deploy.md)) |
| `research/` | math, harness, audits ([audit-independent.md](research/audit-independent.md), [audit-fixes.md](research/audit-fixes.md), [audit2.md](research/audit2.md), [audit-v7.md](research/audit-v7.md) with PoCs in `test/audit/AuditV7PoC.t.sol`), [live replay](research/live-replay.md), deploy notes |

## Run

```sh
./e2e.sh                                       # everything: build/size, all tests + invariants, both replays, par check, UI data, UI smoke (E2E_LIVE=1 adds a read-only testnet check; E2E_APP=1 the dApp smoke)
forge test                                     # all suites; the replay is skipped without REPLAY_CSV
HURDLE_SKIP_GAS=1 forge coverage --report summary --ir-minimum   # the gas-budget asserts are skipped (instrumentation inflates gas)
# replay a real week through the hook + two vaults (30–60 s), check par against the offchain reference, build the UI data
REPLAY_CSV=data/weeks/2026-10-31.csv REPLAY_OUT=demo/out/range-week.csv forge test --match-contract ReplayTest -vv
python3 data/par_check.py data/weeks/2026-10-31.csv demo/out/range-week.csv --twap
python3 demo/build_json.py demo/out/range-week.csv "Range-bound week (Oct 31 – Nov 6)"
# second week: data/weeks/2026-11-07.csv -> demo/out/down-week.csv, "ETH −14% week (Nov 7 – 13)"
cd demo && python3 -m http.server 8000         # open http://localhost:8000/ui/
```

Live wallet flow (spends testnet gas, needs the hourly deposit window; not part of `e2e.sh`): fund a throwaway key in a chmod 600 file, then
`UITEST_KEY_FILE=~/.config/hurdle/uitest.key node app/web/e2e/wallet-flow.mjs` (headless Chromium + injected wallet; mints, swaps, deposits, withdraws on the live dApp; screenshots go to `design/mockups/v2/build/walletflow-<n>.png`).

**Coverage** (`src/`, 2026-11-29, 197 tests passing, 1 skipped, in 23 suites with 24 invariants; `--ir-minimum`, so source maps are approximate): 94.6% lines (698/738) / 80.3% branches (143/178). Per file (lines / branches): vault 93.7% / 85.4%, hook 99.0% / 94.4%, oracle 96.8% / 66.7%, factory 94.4% / 16.7%, vault code 90.9% / 0%, dynamic-fee example 87.0% / 50%. The weakest branches are the factory and oracle guards (`CODEHASH`, `WrongHook`, `CreateFailed`, `consult` reverts); uncovered branches are mostly `require` guards and safety early-returns.

## Limits (known, documented)

- The TWAP ring holds 32 entries written at least 60 s apart (so it spans at least ~31 minutes, more in
  sparse trading), and `twapTick` reverts until the pool has 10 minutes of history. A young pool cannot
  be used until then, so deployment is two steps.
- Deposits are in kind and only in the first `DEPOSIT_WINDOW` (5 min) of an epoch; later they revert
  `DepositWindowClosed`. Depositors wait for the next epoch (1 h in the demo). Only the first deposit is
  valued (at TWAP) and sits idle until the curator rebalances.
- A withdrawal mid-epoch leaves without that partial epoch's guarantee. If the vault is ahead of par,
  the withdrawn shares first pay their pro-rata share of the pending recoup and carry. Withdrawals
  never wait on settlement: if settling or the price read reverts, they pay out in kind without it (`test_poolAndWithdrawalsSurviveBrokenOracleReads`: every hook read reverting still leaves the pool tradable and withdrawals paying).
- NAV and par are valued at TWAP, which matters only at settlement and for crystallized carry.
- Fee-cap residual (wash-fee bound): same-block washing has no effect, but wash swaps spread across blocks can still
  inflate par, and drain the bond, by up to the cap: 80% APR × the real elapsed time on the 0.05% tier, i.e. ≤ 0.91 bp of NAV
  per hour (~22 bp per day). The cap is calibrated on the 0.05% tier but the factory accepts any canonical-hook pool, so
  the vault constructor scales it by fee tier: `maxFeeAprBps = 8_000 × key.fee / 500`, at most 100_000 (1000% APR,
  reached at 6_250 pips). The bound per hour scales the same way: 0.91 bp/h at 0.05%, 5.5 bp/h at 0.3% (measured in
  `test/FeeCapAttack.t.sol`, which runs on a 0.3% pool), and a vault on a 1% tier is held to
  the 1000% ceiling (~11.4 bp/h). A dynamic-fee pool's key carries a flag, not a rate, so its vault calibrates the cap
  on the base fee its hook declares (`hurdleCapFee()`; 500 pips = 80% APR for the example hook), and vault creation
  reverts (`DYNFEE`) on a dynamic-fee pool whose hook declares none (so the live `HurdleHook` cannot back one: it never calls `updateDynamicLPFee`, so on a dynamic-fee pool its LP fee stays 0 and par would be principal only, `test_dynamicFeePool_chargesNoFee`).
  In volatile hours the example hook charges up to 20x its base fee, so par's fee credit is clipped at the base
  tier's cap there (par is credited less than the pool really earned, which favours the curator slightly in those
  hours). Real fee APR scales with the tier too, so the cap clips real hours no more
  often than on 0.05%. It is a per-vault immutable (`maxFeeAprBps()`), so depositors can read it; to pick a
  different calibration, change the base `MAX_FEE_APR_BPS` and the ceiling at deploy time ([research/fee-cap.md](research/fee-cap.md) section 6). The cap is a rate, so settling late does not widen the per-hour exposure and no
  maximum settlement interval is needed (a one-epoch clamp was tried and dropped: a late settle then handed
  real fees to the curator as excess). Worst case, an attacker who is the dominant LP (recycling the fees it
  pays) washing every block drains a 10% bond in ~46 days, down from ~12 days at the old 300% cap; the
  attack test `test/FeeCapAttack.t.sol` measures exactly the cap per epoch.
  Only an idle or out-of-range vault is exposed. An in-range vault is a real LP in the wash: in
  `test_attack_inRangeVaultIsNotDrained` (same wash, vault re-centred at +-120 ticks) it earns +36% of NAV in one
  epoch against par's uncapped fee credit of 0.44% (~82x, its concentration factor; pinned at >= 50x), so no shortfall arises and
  the bond is untouched (v8: and the curator earns no carry on that concentration). The curator's defence is to stay in range (the live curator bot re-centres); a
  vault left idle or out of range for days is the exposed case.
  80% is ~2x the p99 of par's
  uncapped hourly fee credit on the two real weeks (p99 40%, max 60%), so it never binds there; a real hour above
  the cap counts as curator excess (6 of 831 hourly settlements over five weeks, all in the 138%-vol Oct 24 week;
  [research/fee-cap.md](research/fee-cap.md)).
- TWAP lag still blocks some rebalances. Against the 30-minute TWAP alone, |spot − TWAP| > 50 ticks in
  2.6–4.6% of minutes per real week (3.4% over five weeks); the 10-minute gate cuts Chaser's refused
  re-centers from 24 to 19 (range week) and 19 to 12 (down week). Moving the gate needs the price held
  ~10 minutes, not 30, but the swap stays within 50 ticks of the 30-minute mark, so it cannot trade
  further from the valuation price. The fired-vault park keeps the strict 30-minute gate.
- Griefing: an attacker can push spot to the swap-band edge in the curator's block so a rebalance swaps
  little. With `maxIdleBps` the call reverts instead (slot kept), so this only delays the curator, at the
  attacker's cost. Fired-vault parks are uncounted, so they cannot be exhausted.
- A curator whose bond drifts under the floor (NAV grew) keeps its range but cannot rebalance or take
  deposits until it tops up; a later miss that takes the bond below half the floor fires it, even a
  miss of a few wei once the bond has drifted below half the floor without a top-up.
- F2 cross-block residual: rebalances need spot, the block-open price and TWAP within
  `maxTickDeviation` of each other, and the swap is bounded by both bands, so a single block's
  sandwich costs at most ~50 bp (`test_fourSandwichedRebalancesLoseLessThanBond`: 4 sandwiches of 40 ticks cost ~38-42 bp each, ~160 bp in all, under 4 x 50 bp and under the bond; a fifth rebalance reverts). A price held off-market across a block boundary passes every check, at
  the cost of a block of arbitrage exposure to the attacker.
- The curator cannot withdraw the bond or bond shares while it manages the vault; only after being fired
  and parked for an epoch (`reclaimBond`).
- Shares are ERC20 but the curator can neither send nor receive them (see Factory/ERC20 notes above). Transfer
  logs: every change of `balanceOf` or `totalSupply` emits `Transfer` (mints from `address(0)`), counting the
  locked bond shares as the curator's: for the curator, log balance = `balanceOf + bondShares`; for everyone else it
  equals `balanceOf`. Not logged: the 1000 dead shares minted to `address(0)` at the first deposit, and the
  re-lock of curator free shares into bond shares on a miss (no change in the curator's log balance).
- Par is endogenous to the vault's own depth: fee growth is per unit of in-range liquidity, so a vault
  that is most of the pool's in-range liquidity dilutes the fee growth par is credited with. With the
  vault at 85% of in-range liquidity, par undercounts a real full-range LP by 23 bp over the test
  (`test_endogenousPar`), in the curator's favour. Negligible on deep pools; a risk on thin ones.
- Settler bounty shares, once minted, are ordinary non-curator shares and are covered by the bond. A
  curator settling from a second address collects its own 5% as covered shares (no deposit window or
  capacity check; bounded at 5% of carry, the same as the known withdraw-and-redeposit route).
- Audit 3 residuals (research/audit3-accounting.md, Resolution column): carry is still charged on the bond
  shares' own excess (curator-to-curator); reclaim does not cover the partial epoch it lands in; the dead
  shares count as a depositor, so the bond pays their 1000-wei slice of a miss. The covered-settle
  guarantee: when the bond is worth what it takes to make depositors whole, they end at par in that same
  settlement, even with the curator holding free shares. Bond tokens that enter the vault are shared with
  every share, so the payout is grossed up by `t / depositorShares` and the curator's lift is re-locked as
  bond shares. "Covered" means bond value >= `owed * (t - b) / (t - x)` (at most the whole shortfall, `b` =
  bond shares, `x` = bond shares + curator free shares); a bond worth only the depositors' slice `owed`
  falls short by about the curator's fraction (`test/audit/ShortfallPayout.t.sol`, 20% free shares).
- After firing, `rebalance` is permissionless and swaps to 50/50, with the same price bounds.
- The curator's own free shares are not covered by its bond: on a miss they take their share of the loss.
  The live demo vaults therefore mint the first deposit's shares to a separate depositor address.
- ERC20 and native-ETH (currency0) pools; fee-on-transfer and rebasing tokens are unsupported (the guard stops
  reentrancy through token hooks, not accounting drift). Vaults deployed directly (not via the factory) are not
  registered; depositors should check `factory.isVault`. The vault has no public `poolKey()` getter (bytecode
  budget under EIP-170; `poolId()` and the factory's `VaultCreated` event identify the pool). The vault runtime is
  close to the 24,576-byte limit (see `forge build --sizes`).
- Par is valued at the TWAP, not spot. Over the ETH −14% week the two differ by up to ~84 bp at a single settlement (28 bp at the
  week end; `data/par_check.py` without `--twap`).
- **Model audits only, no external human audit.** The final source has had model-based audits (audit2, audit3,
  research/) and a multi-model review council, but no independent human Solidity review. The custom accounting
  (shares, bond, deficit, shortfall gross-up, carry) is high-impact; do not rely on the depositor guarantee with
  meaningful funds before an external audit. Testnet only (mock tokens).
- **Live flow is synthetic or replayed.** The testnet pools have no organic traders. Volume comes from the worker keeper's
  round trips (plus one 2h20m replay of real mainnet swaps, [research/live-replay.md](research/live-replay.md), v6 pool only) (size set by `ROUNDTRIP_WETH`, default 2 mWETH per leg, every 10 min), and the keeper also acts as the
  arbitrageur that returns spot to a reference tick after park/re-centre swaps. Carry, fees and the depositor-vs-par line on the live
  vault pages therefore reflect that script, not market demand: expect fees on the order of 3 bp of NAV per hour on an in-range ±2% vault (2 mWETH per leg on the v6 pool depth), and bond drains on the passive/out-of-range ones. The replays on real swap data (above) are the evidence for the mechanism.
