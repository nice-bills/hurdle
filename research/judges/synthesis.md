# Judge panel synthesis (Dec 1)

| Entry | Judge A (Opus) | Judge B (Sonnet) | Judge C (GPT) | Average |
|---|---|---|---|---|
| Zenith | 4.30 | 4.48 | 4.73 | **4.50** |
| **Hurdle** | 3.78 | 3.90 | 4.70 | **4.13** |
| Oath | 3.83 | 4.03 | 4.04 | 3.97 |
| Surety | 3.38 | 3.70 | 3.93 | 3.67 |
| LostWax | 3.00 | 3.41 | 3.93 | 3.45 |
| Cadra | 2.28 | 2.77 | 3.88 | 2.98 |

All three judges would fund Zenith. Hurdle averages 2nd. Our Functionality score is the best (4.5–4.7). **Originality and Presentation are our weakest.**

## What all judges praised (keep and lead with it)
- The most complete product: live app, indexer, 24/7 keeper, native-ETH vaults, factory.
- `ParHistory.sol`: par as a public oracle other protocols can use. *No other entry has this* (Judge A).
- Par is computed in closed form from block-open fee growth, so wash trades inside a block can't move it.
- A live firing on chain.

## What they hit (ranked by how much score it costs)
1. **Concentration paid as skill (A, implied by B).** Par is per unit of capital. A narrow range is leveraged liquidity, so in a calm week it beats par without any skill and earns 20% carry. Our own `test/FeeCapAttack.t.sol:160` shows +36% vs 0.44%. Zenith scores per unit of liquidity and proves concentration alone scores zero.
2. **The fee cap is a heuristic (B, A).** `maxFeeAprBps` in `HurdleVault.sol` is tuned on one fee tier and clips real fee bursts in the curator's favour. "Par" is our whole claim, and the cap makes it look approximate next to Oath's "exact to the wei".
3. **Overclaim "guarantees at least par" (A, C).** The guarantee only holds while the bond lasts (v3 left depositors 0.77% below par).
4. **Evidence from 2 selected weeks (C, B).** They want a walk-forward replay across many periods, including adverse deposit/withdraw timing.
5. **README "version soup" v3→v7, hard to read (A).** Presentation scored 3.5–3.8.
6. **Complexity:** `HurdleVault.sol` is 1,072 lines (B, C).
7. Rivals have an attack table where each row names a test, plus mutation testing (Zenith, Surety). We don't.

## Fix plan (by Dec 3)
| # | Fix | Hits | Size |
|---|---|---|---|
| F1 | **Answer concentration head-on.** Recommended: make carry concentration-neutral by charging carry only on return above a *leverage-matched* par (par scaled by the vault's liquidity-per-capital vs full range), so a lucky narrow range earns no carry from leverage alone. Shortfall vs plain par still pays depositors. Add a test showing concentration alone earns zero carry. Fallback if too risky for the deadline: README section "Why per-dollar" with backtest numbers (the bond prices the leverage risk; the average curator burns more than half a 5% bond) | Original, Execution | contract change + redeploy: about 6–10 h. Fallback: 1 h |
| F2 | **Fee cap:** measure how often it binds on all real data we have; if it's rare, publish "binds in X of N settlements, max clip Y bp" plus a test; if not, raise it or remove it | Execution | 2–3 h |
| F3 | **Wording:** "bond-backed par floor" / "at least par, up to the bond" everywhere (README, app meta, deck) | Presentation, trust | 30 min |
| F4 | **README rewrite:** one version, at most a 1-page pitch; move v3–v6 history to docs/HISTORY.md; lead with the guarantee, the backtest chart, the live firing and ParHistory | Presentation | 2 h |
| F5 | **Claim → test table** (every README claim names a test) + mutation-testing run on the core vault math | Execution | 3 h |
| F6 | **Walk-forward replay:** extend the replay to every week we have data for, plus adverse deposit/withdraw timing; publish the distribution, not two weeks | Impact, Execution | 4–6 h |
