# Judge review: Hurdle v6 (strict UHI11 judge, mock)

Date: 2026-11-29. Reviewer stance: the BiShield judge (research/judging-rubric.md): reads functions, rewards tests that prove claims, marks down documented limits that exclude real pools.
Source reviewed: `src/HurdleHook.sol` (324 lines), `src/HurdleVault.sol` (824), `src/HurdleVaultFactory.sol` (34), all of `test/`, README.md, IDEA.md, research/prior-art.md. Nothing in src/ or app/ was changed.

## 0. Verdict in one table

| Category | Score | One-line reason |
|---|---|---|
| Original Idea | 4.0 | Onchain passive-LP benchmark + curator first-loss bond + auto-fire has no direct precedent; the hook itself is a v3-style oracle. |
| Unique Execution | 3.5 | Careful engineering and proof-style tests, but the hook uses 3 simple callbacks and no v4-specific primitive (no BeforeSwapDelta, no hook-owned liquidity). |
| Impact | 3.0 | Real problem, big market, but it only runs on a brand-new pool with HurdleHook as its only hook, no native ETH, non-transferable shares, 5-minute deposit window. |
| Functionality | 4.0 | Live v6 with three vaults, a real fire, keeper, dApp; but live flow is synthetic and carry has never shown live. |
| Presentation | 3.5 | Strong why (portable alpha, Bitquery numbers), real-swap replay chart and video; README is a wall of text and the Limits section is longer than the mechanism. |
| **Average** | **3.6** | BiShield was 3.3. |

## 1. Test coverage (measured)

Command: `forge coverage --report summary --ir-minimum` (foundry, 2026-11-29). 124 tests: 122 passed, 1 skipped (`test_replay`, needs REPLAY_CSV), 1 failed under coverage only. `test_gasOverheadOfHookSwap` fails because instrumentation inflates gas (226,803 ≥ 220,999). It passes in plain `forge test`. With a failure, forge prints no table, so the numbers below come from a rerun with `--no-match-test test_gasOverheadOfHookSwap`.

| File | Lines | Statements | Branches | Functions |
|---|---|---|---|---|
| src/HurdleHook.sol | **96.97%** (96/99) | 94.74% (126/133) | **83.33%** (15/18) | 100% (15/15) |
| src/HurdleVault.sol | **98.66%** (369/374) | 96.73% (532/550) | **71.43%** (80/112) | 100% (47/47) |
| src/HurdleVaultFactory.sol | **100%** (8/8) | 100% (7/7) | **100%** (1/1) | 100% (2/2) |
| **src/ total** | **98.3%** (473/481) | 96.3% (665/690) | **73.3%** (96/131) | 100% (64/64) |
| Whole repo (includes script/, test utils) | 82.52% | 83.26% | 64.05% | 91.13% |

Uncovered branches (lcov; `--ir-minimum` source maps are approximate, so some constructor `require`s show as unhit although `test_constructorRejectsBadParams` hits them):
- HurdleVault: 161–164, 192, 201, 213, 218, 257, 290–291, 337–339, 366, 382–383, 406, 439, 455, 460–461, 542, 551, 750, 763, 786, 790, 810, 815.
- HurdleHook: 146, 186, 189.

The ones a judge would care about:
- **763**: `_swapToRatio` "bands do not overlap: re-range without swapping". This is a safety path with no test.
- **542**: `_payShortfall` with no depositors (`t == x`).
- **551**: the `paid > owed` clamp.
- **460–461**: `_settle` on an empty vault or same block.
- **786**: `unlockCallback` from a non-manager.
- **337–339**: the `postBond` guards (non-curator, fired).
- **Hook 186/189**: the `consult` reverts for cardinality 0 and for `secondsAgo > now`.

Branch coverage of 71% on the vault is the number a strict judge quotes. Most misses are one-line revert guards (each is a 5-minute `expectRevert` test); 763 and 542 need real scenarios.

Also: the gas test is fragile under instrumentation. Mark it `forge-config: default.isolate` or skip it under coverage, so `forge coverage` exits green and prints its table.

## 2. Scores in the judge's voice

### Original Idea: 4.0
**Liked.** "Portable alpha for LPs" is a new contract between curator and depositor, not another rebalancer. `HurdleVault.benchmark()` prices a virtual full-range position from two pool snapshots (`2·L·s1 + fees`), so par needs no oracle and no self-report, and `_payShortfall` makes the curator's own bond pay any miss. Firing in `_settle` (bond below half of `minBondBps` after a paid miss, then `park()` to full range, which is par by construction) is a clean end state. I did not find an ALM vault (Arrakis, Gamma, Charm, Bunni) that pays depositors a shortfall against an onchain benchmark.
**Improve.** The hook is a stripped Uniswap v3 oracle (`_write`, `consult`, `_cumulativeAt`) plus a block-open snapshot. The new idea lives in the vault, not the hook. Pitch the two hook-only pieces that make the benchmark safe and could not exist without a hook: the pre-swap accumulator (same-block manipulation has zero weight) and `referenceFeeGrowth` (same-block wash cannot move par). Prove the second against a hookless pool (see section 4, test H1).

### Unique Execution: 3.5
**Liked.** Writing the accumulator in `beforeSwap` before the price moves is the right call, and `test_bigSwapInFinalBlockDoesNotMoveTwap` plus `test_referenceFeeGrowthIgnoresSameBlockSwaps` prove it. `withdraw` runs `settleForWithdraw` and `crystallize` as try/catch self-calls, so a broken oracle cannot lock exits, and `test_withdrawSurvivesOracleRevert` and `test_firingSettleSurvivesFailedPark` prove the fail-safe. Tests that prove claims: `test_measureMaxError` asserts the README's 2.5e-18 error bound against real v4 accounting; `test_attack_onTimeEpochDrainBoundedByCap` asserts the wash really produces more than 5x the cap and the drain still stops at the cap; `test_attack_inRangeVaultIsNotDrained` shows the attack fails on an in-range vault. 17 stateful invariants (`invariant_depositorsAtParAfterCoveredSettle`, `invariant_depositWithdrawNoProfit`) and a fuzz (`testFuzz_noiseNeutrality`).
**Improve.**
- Hook permissions are `afterInitialize | beforeSwap | beforeDonate`; it returns `ZERO_DELTA` and fee 0. No BeforeSwapDelta, no custom accounting, no hook-owned liquidity. The vault uses `unlock` and `modifyLiquidity` like any external LP.
- `_write` runs 2 SSTOREs plus `getFeeGrowthGlobals` on every block's first swap (~40k gas); `test_gasOverheadOfHookSwap` only asserts below 45k. It does not prove the claim that later swaps in the same block pay nothing.
- `HurdleHook` never uses BaseHook's `onlyValidPools`, so any pool can be initialized with it. That is fine, but say so: the hook has no allowlist and no admin.
- The replay assertion (`ReplayTest.test_replay`, "depositor fell below par at a settlement") only runs with `REPLAY_CSV` set. A plain `forge test` and coverage skip it, so the headline result is not in the default suite.

### Impact: 3.0
**Liked.** The problem is real and sized (Bitquery: v3 LPs earned $42M in fees and still lost $20M; managed vaults charge fees regardless). "Capacity = bond / minBondBps" turns reputation into collateral, which is a reason for good curators to opt in.
**Improve.** The limits in section 3 remove most real pools today:
- vaults only run on a new pool whose only hook is HurdleHook (factory `WrongHook`), so it cannot serve today's deep pools;
- native ETH is rejected (`require(... != address(0), "NATIVE")`), and the deepest v4 ETH pools use native ETH;
- the bond and NAV must be token1, while the demo's mocks were ordered so token1 is the stablecoin (on mainnet WETH/USDC, token1 is WETH);
- dynamic-fee pools get fee 0, because the hook never sets one;
- shares are not ERC20.

Your own test `test_constructorRejectsBadParams` asserts `"NATIVE"`. This is the BiShield tick-spacing pattern again: the judge will quote that line.

### Functionality: 4.0
**Liked.** v6 is live with hook, factory and three factory vaults. The 2026-11-26 story is onchain with tx links: a −555-tick move, then Reckless missed par, the bond paid, it was `Fired` and parked in one tx, and `rebalance` now reverts `AlreadyParked`; then the keeper's `SettlerPaid` fired each hour. The dApp, the 24/7 keeper and `e2e.sh` (build, tests, invariants, replays, par check, UI smoke) are real.
**Improve.** All flow is the project's own keeper (README "Live flow is synthetic"), and carry has never shown on any deployment ("Carry has not shown yet"). The Chaser re-centre needed manual two-step `rebalance` calls after the bot's strict call kept reverting `RebalanceIncomplete`. Show one live epoch where a curator beats par and earns carry before judging.

### Presentation: 3.5
**Liked.** The why comes first (portable alpha, the evidence that active LP loses), then one formula, then a replay on real swaps with a results table. The video (`demo/video/hurdle-demo.mp4`) and the static replay chart show par, vault and depositor lines.
**Improve.** The README spends about 900 words on Limits, more than on the mechanism, and mixes audit-residual detail (`owed * (t - b) / (t - x)`) into the pitch. There is no slide deck. The judge praised BiShield's slides for highlighting the data. Make 5 slides: problem, par formula, replay chart, live fire tx, limits with fixes.

## 3. Limits a judge will mark down

"Redeploy?" asks whether a contract fix forces a redeploy of the live v6 contracts. The hook holds no vault logic, so vault-only changes need a new factory and new vaults on the same hook and pool. Hook changes need a new mined hook address, a new pool and everything else.

| # | Limit | Real impact | Cheapest fix | Redeploy? |
|---|---|---|---|---|
| L1 | **Canonical-hook pools only.** `HurdleVaultFactory.create` reverts `WrongHook` unless `key.hooks == hook`. (BaseHook's `InvalidPool` / `onlyValidPools` is not used: the hook accepts any pool, but vaults only accept HurdleHook pools.) The hook also takes the pool's one hook slot. | **Highest.** No existing v3 pool, hookless v4 pool or other-hook v4 pool can host a vault. Liquidity has to move to a new, thin pool, which makes L9 (endogenous par) and manipulation cost worse at launch. It cannot be stacked with a dynamic-fee or MEV hook. | **Doc + test now:** state why the hook is required, and prove it with test H1 (a hookless pool's par moves under same-block wash; the hook pool's does not). **Contract later:** ship `HurdleOracle` as an abstract base that other hooks can inherit (their pools become Hurdle-capable), and/or a `HurdleVault` variant whose oracle is an adapter (for example a v3 pool's `observe`) so it can LP in hookless pools. | Base-contract refactor: no (new contract, v6 untouched). Adapter vault: new factory and vaults only; the v6 hook stays. |
| L2 | **No native ETH** (`"NATIVE"` in the constructor; asserted in `test_constructorRejectsBadParams`). | **High.** The main v4 ETH/USDC and ETH/USDT pools use native ETH (currency0 = 0). A judge will read this as "does not work on the pool that matters". | **Contract:** use `CurrencyLibrary` transfer and balance, a payable `deposit`/`firstDeposit`, and settle native with `manager.settle{value:}`. About 40 lines, plus a native-pool fixture test. | Vault and factory only. A native demo pool needs a new pool on the same hook. |
| L3 | **Numeraire is always token1.** Bond, NAV, par and shares are in token1 (`_value`, `postBond`). | **Medium-high.** On mainnet WETH/USDC (USDC address < WETH), token1 is WETH, so the bond and par would be in WETH. The demo mocks were ordered on purpose (`wethIs0 = true`). v4 ran with mWETH as the bond, so it works, but depositors want a USD guarantee. | **Contract:** an immutable `numeraireIs0` flag that swaps the roles in `_value` and the bond transfers. **Doc now:** say the v4 deployment ran on the other orientation, and add a test fixture that runs the core suite with token0 as the numeraire. | Vault and factory only. |
| L4 | **Fee-tier assumption.** `maxFeeAprBps = fee * 16`, ceiling 100_000 at ≥ 6_250 pips. It assumes "real fee APR scales with the tier" with no data (calibration is on 0.05% only). | **Medium.** Volume falls as the fee rises, so on 0.3% and 1% the cap is loose: the wash bound becomes 5.5 bp/h and 11.4 bp/h, and an idle vault's 10% bond drains in **~7.6 days on 0.3% and ~3.7 days on 1%**, against 46 days on 0.05%. On the 0.01% stable tier the cap is 16% APR, so real fee bursts during a depeg are clipped and depositors are under-credited. | **Data + doc first:** replay one real 0.3% week and one 0.01% week through the cap (the python tooling exists) and publish p99 per tier. **Contract:** make `maxFeeAprBps` a constructor argument the factory bounds per tier. | Vault and factory only. |
| L5 | **Dynamic-fee pools.** README says they are "held to the 1000% ceiling", but HurdleHook never calls `updateDynamicLPFee` and returns fee 0 from `beforeSwap`, so a dynamic-fee pool on this hook charges **0 fees**. | **Medium.** The README claim is misleading (the feature does not exist), and it excludes every dynamic-fee design. | **Doc:** state that dynamic-fee pools are unsupported (they would pay no fees). **Contract:** reject `key.fee == 0x800000` in the factory. | Factory only. |
| L6 | **Wash-fee residual.** Cross-block wash can inflate par up to the cap: 0.91 bp/h of NAV on 0.05%. | **Low-medium on 0.05%, worse by tier (L4).** Only idle or out-of-range vaults are exposed (proved by `test_attack_inRangeVaultIsNotDrained`). The attacker must be the dominant LP to recycle the fees it pays. | **Test (cheap):** a multi-day drain test that asserts the 46-day figure (U4). **Contract (optional):** after N epochs out of range, credit par with at most the vault's own realised fee growth, or auto-park. | Vault only. |
| L7 | **TWAP warm-up.** `twapTick` reverts `InsufficientHistory` for 10 minutes. The ring is 32 entries at ≥ 60 s; the deploy has two steps. | **Low.** It costs once per pool. A judge will note it only as "two-step deploy". | **Doc only** (already there). Optionally have the factory pre-check `twapTick` so `create` fails with a clear error. | None. |
| L8 | **Deposit window.** Deposits only in the first 300 s of an epoch, in kind (both tokens at the vault's ratio), and only when spot, block-open and TWAP agree, `deficit` ≤ 1 bp, and the bond is above the floor. | **Medium (UX).** With 1 h epochs a deposit is open 8% of the time. With daily epochs it is 5 minutes a day. Single-token users cannot deposit. | **Periphery, no core change:** a `DepositQueue` that holds requests and lets the keeper execute them through `deposit()` inside the window, plus a zap that swaps one token to the ratio. | **None:** it calls the existing v6 `deposit` (the queue becomes the share holder, so it must track sub-balances, because shares are non-transferable). |
| L9 | **Endogenous par on thin pools.** At 85% of in-range liquidity, par undercounts by 23 bp (`test_endogenousPar`). | **Medium, because of L1:** new pools start thin, so this is the launch case, not an edge case. It favours the curator. | **Test:** assert the 23 bp number (U9). **Contract:** a factory or settle-time check that caps the vault's share of in-range liquidity. | Vault only. |
| L10 | **Non-transferable shares** (no ERC20). | **Medium for Impact:** no secondary market, no collateral use, no aggregator listing. | **Doc** (it is a deliberate scope limit). **Contract:** ERC20 shares with a `deficit` checkpoint on transfer. | Vault only. |
| L11 | **One range per vault.** `_tickLower`/`_tickUpper` are a single position. | **Low-medium:** no base+limit (Charm) or multi-range strategies. | **Doc:** the par guarantee does not depend on it. | Vault only. |
| L12 | **Rebalance gates refuse real re-centres.** The TWAP lag refuses 19 (range week) and 12 (down week) Chaser re-centres. | **Low-medium:** the curator loses alpha after real moves, and live it needed manual two-step calls. | **Doc** plus a replay assertion (U8). | None for doc. |
| L13 | **Mid-epoch withdrawal loses that epoch's guarantee.** | **Low** at 1 h epochs; matters at daily epochs. | **Doc.** | — |
| L14 | **Plain ERC20 only** (no fee-on-transfer or rebasing, such as stETH). | **Low.** | **Doc** (already there). | — |
| L15 | **Model audits only; synthetic live flow.** | A judge discounts Functionality slightly. | **Doc** (already honest). | — |

Most judge-visible in a function-level read: L1, L2 (the `"NATIVE"` line is in the constructor and in a test), L5 (the README says something the code does not do), L4.

## 4. README claims without a proving test

| # | README claim | What exists | Proposed test (name, then what it asserts) |
|---|---|---|---|
| U1 | "later swaps in the same block skip both writes"; "~12k TWAP write + ~28k fee-growth snapshot" | `test_gasOverheadOfHookSwap` asserts only total < 45k | `test_gasSecondSwapInBlockHasNoOverhead`: two swaps in one block on the hook pool and on the no-hook pool; assert the second swap's hook overhead < 3k gas, and that `oracleState` and `referenceFeeGrowth` are unchanged by it. |
| U2 | "Real fee APR scales with the tier too, so the cap clips real hours no more often than on 0.05%" | none (only 0.05% data) | `data/fee_cap_by_tier.py` plus `test_replay_feeCapBindRate_0_3pct` (REPLAY_CSV on a real 0.3% week): assert the share of hours where the cap binds is ≤ the 0.05% rate (6/831). |
| U3 | "a vault on a 1% tier or a dynamic-fee pool is held to the 1000% ceiling" | `test_feeCapScalesWithFeeTier` checks only the stored number | `test_dynamicFeePool_chargesNoFee`: initialize a 0x800000 pool on HurdleHook, swap, assert `feeGrowthGlobal` stays 0. This proves L5, so change the README or reject the pool in the factory. |
| U4 | "drains a 10% bond in ~46 days, down from ~12 days" | per-epoch cap tests only | `test_attack_bondDrainDays`: wash every block for 48 hourly epochs on an idle vault; assert the cumulative drain equals 48 × cap ± 1 wei, and extrapolate the time to drain 10% within ±5% of 46 days (0.05% tier) / 7.6 days (0.3%). |
| U5 | "each rebalance can lose at most ~maxTickDeviation bps ... a curator (or MEV) cannot extract more than the bond in one epoch" | `test_constructorRejectsUnsafeDeviation` (parameter check) and `test_swapBoundedByReferenceAndTwap` (one swap) | `test_fourSandwichedRebalancesLoseLessThanBond`: an attacker pushes spot to the band edge before each of 4 rebalances and back after; assert the NAV loss ≤ 4 × 50 bp ≤ `bondValue()`, and that a fifth reverts `TooManyRebalances`. |
| U6 | "Depositors are never below par at any of the 166 hourly settlements" | asserted in `test_replay`, but skipped without REPLAY_CSV (not in `forge test` or coverage) | `test_replaySlice_depositorsAtPar`: commit a 2,000-swap slice of the down week as a fixture and run it by default; assert the minimum depositor/par ≥ 1.0. |
| U7 | "on-chain par matches ... to within 0.001 bp" | the python gate is 0.01 bp (10× looser than the claim) | Tighten the `par_check.py` gate to 0.001 bp, or change the claim to match the gate. |
| U8 | "the fee cap never binds on these two weeks"; "cuts Chaser's refused re-centers from 24 to 19 ... 19 to 12" | numbers from offchain runs | In `test_replay`, count `bench < uncapped` hours and `PriceDeviation` refusals; assert capBinds == 0 and refusals == 19 / 12 per week. |
| U9 | "par undercounts a real full-range LP by 23 bp" | `test_endogenousPar` asserts only the direction | Add `assertApproxEqAbs(undercountBp, 23, 2)`. |
| U10 | "an in-range vault earns +10.6% of NAV ... 168x" | the test asserts only `navNow - nav0 ≥ uncapped` | Assert the ratio ≥ 100x so the 168x claim is pinned. |
| U11 | "Gas griefing a self-call into an out-of-gas leaves 1/64 of the gas, far less than the payout needs" (`withdraw` NatSpec) | none | `test_withdrawCannotBeGasGriefed`: call `withdraw` with a gas limit sized so `settleForWithdraw` runs out of gas; assert the whole call reverts (it does not pay out while skipping the settle). |
| U12 | "`previewDeposit` quotes it, never under" | `test_previews` checks one state | `testFuzz_previewDepositNeverUnder(shares, tickMove)`: assert quote ≥ actual pulled for both tokens. |
| U13 | Fail-safe (implied; BiShield's judge rewarded it): "a dead vault leaves the pool normal" | none explicit | `test_poolTradesNormallyWithDeadVaults`: fire and park all vaults, revert the oracle reads (mock), then swap and add or remove liquidity directly; assert no revert. Plus `testFuzz_beforeSwapNeverReverts(tick, gap)`. |
| H1 | Pitch claim "the hook is necessary" (not in README, needed for L1) | none | `test_hooklessPoolParIsWashable`: on a hookless pool, same-block wash moves `getFeeGrowthGlobals` and so par; on the hook pool `referenceFeeGrowth` is unchanged. This turns L1 into a justified design choice. |

## 5. Prior art and what Hurdle does that they do not

| Project | What it is | Benchmark? | Curator capital at risk? | Auto-removal? |
|---|---|---|---|---|
| **Arrakis** (v2, Modular, Pro) | Managed v3/v4 vaults; Pro serves token issuers | No; fees on absolute earnings | No | No (governance or owner swaps the manager) |
| **Gamma** (Hypervisors) | Active range manager, 10% performance fee | No | No | No |
| **Charm Alpha Vaults** | Rule-based base + limit orders, passive strategy | No | No (no discretionary curator) | n/a |
| **Bunni v2** | v4 hook with LDF "shapeshifting" liquidity and an am-AMM manager auction (the manager pays rent for fee rights) | No | Yes, but as rent for fee control, not as a guarantee to LPs | The auction replaces the manager, not a performance rule |
| **am-AMM paper** (Adams et al., arXiv 2403.03367) | Auctioned pool-manager seat | No | Rent | Outbid |
| **MaxFi** | Performance-fee-only LP manager | No (absolute earnings) | No | No |
| **Bancor v2.1 IL protection** | Protocol-funded insurance vs HODL | HODL, offchain-defined, paid by token minting | Protocol, not the manager | No |
| **Uniswap FLAIR** | Offchain LP competitiveness metric | Yes, but offchain and informational | No | No |
| **v4 oracle hooks** (v3-style TWAP hooks, Uniswap example oracle) | Price accumulators | No | No | No |
| **Morpho / Euler vault curators** | Lending-vault curation, reputation only | No | No | No |

**What Hurdle does that none of them do (the Originality pitch):**
1. It computes the passive-LP benchmark onchain, in closed form, from the same pool's own `feeGrowthGlobal` and TWAP (`HurdleVault.benchmark`), with no oracle and no reporter.
2. The curator posts first-loss capital that pays depositors the gap to that benchmark every epoch (`_payShortfall`). Arrakis and Gamma take fees whatever the outcome; Bunni's rent buys fee rights; Bancor's insurance was paid by the protocol, not the manager.
3. A rule fires the curator, not governance: a paid miss that leaves the bond below half the floor sets `fired` and parks full range, which is par by construction, so the end state is the benchmark itself.
4. Capacity is earned: AUM ≤ bond / `minBondBps`, so a curator's track record becomes collateral and is never self-reported.
5. A hook primitive makes an onchain benchmark safe: the block-open `feeGrowthGlobal` snapshot (`referenceFeeGrowth`) plus the pre-swap accumulator. Same-block wash and manipulation cannot move par. No prior hook snapshots fee growth for this purpose.

## 6. Top fixes ranked by points gained per hour

| Rank | Fix | Hours | Expected gain | Points per hour |
|---|---|---|---|---|
| 1 | Fix the README dynamic-fee claim (L5), add `test_dynamicFeePool_chargesNoFee` (U3), and reject 0x800000 in the docs | 0.5 | +0.1 Execution (removes a code-vs-docs contradiction) | 0.2 |
| 2 | `test_hooklessPoolParIsWashable` (H1) + one README paragraph "why a hook, why a new pool" (reframes L1) | 1.5 | +0.25 Original, +0.25 Impact | 0.33 |
| 3 | Gas / fail-safe / sandwich proof tests: U1, U13, U5 | 2.5 | +0.25 Execution, +0.1 Functionality | 0.14 |
| 4 | 5-slide deck (problem, par formula, replay chart, live fire tx, limits with fixes) and a README trimmed to a 1-screen pitch with Limits moved to research/limits.md | 3 | +0.5 Presentation | 0.17 |
| 5 | Native ETH support in the vault (L2) plus a native-pool fixture test, as new vaults on the v6 hook (no hook redeploy) | 4–6 | +0.5 Impact, +0.1 Execution (removes the `"NATIVE"` line the judge would quote) | ~0.1 |

Ranked by points per hour: 2, 1, 4, 3, 5. Runner-up: lift vault branch coverage from 71% to 90%+ (the expectRevert guards plus scenarios for lines 763 and 542) and make `forge coverage` exit green. About 2 h, +0.15 Execution. Also cheap: U9 and U10 (pin the numbers, 15 minutes each), and run a slice of the replay by default (U6, 1 h), so the headline "never below par" is in `forge test`.

## Path to 4.5

Target: 4.5 or higher in Original, Execution, Impact and Functionality by Dec 3 (about 3.5 days, about 30 working hours).

Assumed to land, already in flight:
- fixes 1, 2 and 4 (proof tests H1, U3, U1, U13, U5, plus the README dynamic-fee fix);
- fix 5 (native ETH vaults);
- research/lp-vs-par.md (64.7% of 1,089 real v3 ETH/USDC positions ended below par, 54% by capital; two more regimes coming).

Starting point with those counted: **Original 4.25, Execution 3.85, Impact 3.6, Functionality 4.0.**

### Redeploy rule (decide once)
- **The v6 hook and pool stay.** Every vault-only change below goes into ONE v7 bundle: a new `HurdleVault` and `HurdleVaultFactory` on the existing v6 hook and pool. The 10-minute TWAP history is already there. Cost: about 3 h (deploy script, `app/shared/deployment-1301.json`, worker and keeper config, README table).
- **Any hook change** (item 8) needs a new mined hook address, a new pool, a 10-minute warm-up, new vaults and new app config. Cost: about 5 h plus the risk of the live story resetting. Do it only if items 1–7 are green by the evening of Dec 1.
- Freeze contracts on **Dec 2 at 12:00 UTC**. Then run the v7 deploy, a full `e2e.sh`, and at least one live settle cycle before Dec 3.

### What separates 4.0 from 4.5+, per category (strict judge)

**Original (4.25 now, needs +0.25).** At 4.0 to 4.25, "the novelty is in the vault; the hook is a v3 oracle". At 4.5+, the hook itself is a primitive nobody else ships and other protocols could use. The judge has to see a v4-native piece that does not exist in Arrakis, Gamma, Bunni or the v3 oracle. The data (lp-vs-par) shows the problem is real but does not make the mechanism newer. Reachable: **yes, 4.5**, via item 7 (and item 8 if time allows) plus the pitch line "the first onchain hurdle rate for LPs".

**Execution (3.85 after the in-flight fixes, needs +0.65).** At 4.0, "careful engineering, good tests, light hook". At 4.5+, a meaningful v4-primitive use visible at function level, near-complete branch coverage, and every headline claim pinned by a test in the default suite. Today a judge reading `_redeploy` sees three separate `manager.unlock` calls (remove, swap, add), each moving real tokens. That is the opposite of flash accounting. Reachable: **yes, 4.5**, with items 3, 6 and 7.

**Impact (3.6 after native ETH and the data, needs +0.9).** At 4.0, "a real problem, measured, works on the main pool type". At 4.5+, it is usable at scale by real pools and real LPs without heroic migration, and the economics work for the curator, who is the side that must opt in. The data now covers market size and LP pain. Still standing:
- L1: a new hooked pool is required, so liquidity must migrate;
- L10: non-transferable shares;
- curator economics are unproven (does carry repay the cost of a 2–10% idle bond?);
- L4: the fee-tier calibration is untested off 0.05%.

Reachable: **no, realistic 4.0–4.25** (see "Can't reach in time").

**Functionality (4.0, needs +0.5).** At 4.0, "live, but synthetic flow and no carry shown live". At 4.5+, the whole loop has run live (deposit by a third party, a beat with carry, a miss paid, a fire and park, a reclaim), on flow a judge accepts as market-like, with green CI. Reachable: **yes, 4.5**, with items 5 and 6 and the v7 deploy including a native-ETH vault.

### Ranked build list

| Rank | Build | Hours | Files | Redeploy? | Expected gain |
|---|---|---|---|---|---|
| 1 | **Put lp-vs-par at the top of the pitch.** One table in the README "Why": 64.7% / 54% below par, median −9.6 bp, plus the two new regimes when they land. Link it from IDEA.md and `/integrate`. | 1 | README.md, IDEA.md, app/web (copy only, after Presentation freeze rules) | No | Impact +0.25 |
| 2 | **Curator economics.** From the replay CSVs: carry earned / bond posted per week (Patient 0.40% carry on a 10% bond ≈ 4% weekly return on bond in the range week), break-even bond yield, and what happens across the 3 regimes. One table, plus the honest loss case (Patient fired in the down week). This answers "why would a curator opt in". | 2 | research/curator-economics.md (new), demo/build_json.py (read-only reuse), README.md | No | Impact +0.25 |
| 3 | **Single-unlock rebalance (flash accounting).** `_redeploy` does remove, swap and add inside ONE `unlockCallback` action. Deltas net in the PoolManager and only the final balance is settled with `_resolve`; there are no intermediate transfers. Test: `test_rebalanceSingleUnlock_netsDeltas` (asserts one `unlock`, token transfers ≤ 2, same resulting position as the current code), and gas before/after. Keep `_swapToRatio`'s bounds unchanged. | 5 | src/HurdleVault.sol (`_redeploy`, `_swapToRatio`, `unlockCallback`), test/HurdleVault.t.sol, test/audit/Audit2Regression.t.sol (rerun K tests) | v7 vaults (bundle) | Execution +0.3 |
| 4 | **ERC20 shares with a curator block.** Make shares ERC20; `transfer`/`transferFrom` revert when `from` or `to` is the curator or `address(0)`. `deficit` is aggregate over depositor shares, so depositor-to-depositor moves change nothing, and `_excluded()` is untouched. Tests: `test_transferBetweenDepositorsKeepsDeficitPerShare`, `test_curatorCannotSendOrReceive`, plus an invariant handler action `transfer`. Removes L10. | 4 | src/HurdleVault.sol, src/IHurdleVault.sol, test/invariant/Handler.sol, test/V4Features.t.sol (or a new V5Features.t.sol) | v7 vaults (bundle) | Impact +0.25 |
| 5 | **Market-like live flow plus a live carry epoch.** The worker keeper replays a scaled hour of real mainnet ETH/USDC swaps from `data/weeks/*.csv` instead of fixed round trips, and the curator bot keeps Chaser in range. Then capture one live epoch where Chaser beats par and `Settled.take > 0`, and a third-party deposit and withdraw through the dApp (`app/web/e2e/wallet-flow.mjs`). Add the tx links to the README story. | 5 (+ wall-clock waiting) | app/worker (keeper flow source), script/Keeper.s.sol, README.md | No (runs on v6, then v7) | Functionality +0.35 |
| 6 | **Branch coverage 71% → 90%+, green coverage, CI.** expectRevert tests for the vault guards (192, 201, 213, 218, 257, 337–339, 366, 786, …), scenario tests for 763 (`test_swapBandsDisjointRerangesWithoutSwap`) and 542 (`test_shortfallWithNoDepositorsIsNoop`), and hook 186/189. Make `test_gasOverheadOfHookSwap` skip under coverage. Add a GitHub Actions workflow running `forge test` plus a committed replay slice (U6), so "never below par" is in the default suite. Badge in the README. | 3 | test/HurdleVault.t.sol, test/HurdleHook.t.sol, test/Replay.t.sol + data fixture, .github/workflows/test.yml | No | Execution +0.2, Functionality +0.1 |
| 7 | **`HurdleOracle` as a composable base hook.** Move `_write`, `consult`, `twapTick`, `referenceTick` and `referenceFeeGrowth` into `abstract contract HurdleOracle is BaseHook` with internal `_hurdleBeforeSwap` / `_hurdleAfterInitialize`. `HurdleHook` becomes a thin subclass, with identical bytecode behaviour, proven by running the existing hook tests on it. Add `HurdleDynamicFeeHook` (an example: oracle plus a volatility fee via `updateDynamicLPFee`) and a test showing a vault settles correctly on it. The answer to L1 then reads: "any v4 hook can inherit the benchmark, so Hurdle is not one pool's hook". The factory needs an allowlist of oracle hooks (owner-less: set in the constructor). | 6 | src/HurdleOracle.sol (new), src/HurdleHook.sol (refactor, NOT redeployed), src/examples/HurdleDynamicFeeHook.sol (new), test/HurdleOracleCompose.t.sol (new), src/HurdleVaultFactory.sol | Live hook: no (the v6 hook is behaviourally identical, so leave it). The factory allowlist is part of the v7 bundle. Deploying the example hook live is optional (+2 h, new pool). | Original +0.25, Impact +0.25, Execution +0.1 |
| 8 | **Par history in the hook (stretch).** Store block-open `feeGrowthGlobal0/1` in each ring observation, and add `parBetween(secondsAgo0, secondsAgo1)`, so any contract (another vault, a lending market, a dashboard) can read a manipulation-resistant passive-LP return for any recent window. That is an "LP hurdle-rate oracle", which no protocol has. Gas: +2 SSTOREs only on ring writes (≥ 60 s apart), not every block. | 8 + 5 redeploy | src/HurdleHook.sol / HurdleOracle.sol, test/HurdleHook.t.sol, script/DeployHurdleHook.s.sol, app config | **Full redeploy** (hook, pool, vaults, app) | Original +0.25, Execution +0.15 |
| 9 | **v7 bundle deploy.** Items 3 and 4, fix 5 (native ETH, plus a native-ETH pool on the v6 hook with its own 10-minute warm-up), and the factory allowlist from item 7. Rerun invariants (`HurdleInvariant`, `NoiseNeutrality`) at a higher run count first. | 3 + 1 regression | script/DeployVaults.s.sol, script/out/, app/shared/deployment-1301.json, README.md | This is the redeploy | Unlocks the gains of 3, 4, 5 and fix 5 |
| 10 | Fee-tier calibration on a real 0.3% week (L4): run the fee-cap python on Uniswap v3 ETH/USDC 0.3% and publish p99 hourly fee APR against the scaled cap. | 4 | data/, research/fee-cap.md | No (doc). A per-tier cap argument would go in v7. | Impact +0.1 |
| 11 | Numeraire flag (`numeraireIs0`, L3) | 3 | src/HurdleVault.sol, tests | v7 | Impact +0.1 |
| 12 | Deposit queue / zap periphery (L8) | 6 | src/periphery/ (new) | No | Impact +0.1 |

**Recommended cut:**
- Do 1–7 and 9: about 1 + 2 + 5 + 4 + 5 + 3 + 6 + 4 = **30 h**.
- Item 8 only if 1–7 are done by Dec 1 evening. Expect to cut it.
- Items 10–12 are cut. Say so in Limits, with the fix named; a judge marks down an unexplained limit more than an acknowledged one with a named fix.

### Projected scores after the recommended cut

| Category | Now (with in-flight) | After 1–7 + 9 | With item 8 |
|---|---|---|---|
| Original | 4.25 | **4.5** | 4.75 |
| Execution | 3.85 | **4.5** | 4.6 |
| Impact | 3.6 | **4.1–4.25** | 4.25 |
| Functionality | 4.0 | **4.5** | 4.5 (risk: a redeploy resets the live story) |

### Can't reach 4.5 in time, and why
- **Impact stays near 4.0–4.25.** It cannot reach 4.5 by Dec 3, for structural reasons that code cannot fix in 3 days:
  1. **Liquidity must move to a hooked pool.** v4 hooks are fixed per pool at initialization, so the deep existing pools (all v3 pools, hookless v4 pools, pools with other hooks) can never host a Hurdle vault. Item 7 lets new hooks include the benchmark, but it does not reach the pools where the liquidity is today. A strict judge weighs "how big the market is" against what it can actually reach.
  2. **The curator must lock capital.** The bond is 2–10% of AUM, idle in token1. Item 2 shows the replay return on bond, but over two to five weeks of one pair. That is not evidence that curators will opt in, and no curator has.
  3. **No external human audit** of high-impact custom accounting (shares, deficit, shortfall gross-up). A judge will not credit "at scale" for depositor-guarantee money without one, and the README says so.
  4. **The wash residual on idle vaults (L6) and the fee-tier calibration (L4)** stay open unless items 10 and 11 land, and they are cut.
- **Functionality at 4.5 depends on wall-clock time.** A live carry epoch needs the price to stay in Chaser's range for a full epoch under market-like flow. If the v7 deploy slips past Dec 2, there may be no clean live cycle on v7. Fallback: keep the v6 story as the live evidence and present v7 as "deployed, first settles running".
- **Item 8 is likely out.** A hook redeploy costs the 10-minute warm-up plus a reset of the live story and of the app configuration, two days before the deadline. The gain (+0.25 Original) is not worth risking Functionality.
- **Regression risk.** Items 3 and 4 touch accounting-adjacent code after three model audits. Mitigation: the existing 23 invariants plus `testFuzz_noiseNeutrality` at higher runs (`FOUNDRY_INVARIANT_RUNS=512`) before the v7 freeze. If item 4's invariant fails at all, drop ERC20 and keep L10 documented: −0.25 Impact, but no broken guarantee.
