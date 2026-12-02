# Does a skilled curator win under v9? (earlier version; v10 is in [winning-curator.md](winning-curator.md))

**Short answer.** Only one with foresight. No causal rule I tried (five, listed below) earns a positive net in more than 1 of the 5 real weeks; an oracle curator that knows the next hour's high and low earns real carry in all 5 (net +0.65% to +1.39% of NAV a week, +13% to +28% of its bond). Depositors were at or above par at every hourly settlement for every curator in every week.

## What was run

Same harness and the same five real mainnet ETH/USDC 0.05% weeks as `test/v9/ReplayV9.t.sol` (hourly settle, 20% carry, 5% bond, `data/weeks/*.csv`). Every curator trades its own vault with $1M and a 5% bond in the same replayed pool. Patient and Chaser are the baseline rows from the existing replay.

| Curator | Rule | Reads |
|---|---|---|
| Patient | static ±10% | nothing |
| Chaser | re-centre ±2% whenever spot leaves it | spot |
| SKILL-A vol-band re-centre | half-width = 3 × trailing hourly vol (24 h); re-centre only when the 30-min TWAP leaves the inner half of the range | past spot, TWAP |
| SKILL-B regime width | each hour, half-width = 2.5 × the last 3 hours' vol (wide when rough, narrow when calm), centred on spot | past spot |
| SKILL-C momentum lean | SKILL-A, with the range leaned a quarter-width toward the last 2 hours' move when it is bigger than 1 hourly vol | past spot, TWAP |
| SKILL-D spike widen | narrow (2 × vol) every hour; if spot runs more than 1.5 × vol from the hour's open, widen once to 6 × vol | past and current spot |
| SKILL-E wide re-centre | SKILL-A at 8 × vol (about ±4%) | past spot, TWAP |
| **ORACLE** | **the tightest range covering the next hour's high and low (perfect foresight; the skill ceiling, not a strategy)** | **the future** |

All five SKILL rules are causal: they read only prices at or before the current row. Widths are rounded to the tick spacing and clamped to ±0.6% to ±6%. A, B and C were fixed before the first run. All three lost, so D (widen when it runs) and E (a much wider range) were added to test the two obvious ways out. Nothing was tuned, and no rule was dropped; all five are in the table. They are the five rules tried, not a search.

Each rebalance is a real `rebalance()` call: it pays the swap fee and goes through the TWAP gate (max 4 per hour, refused when spot and TWAP disagree). A curator refused for being under the bond floor tops the bond up to 1.5× the floor and retries once (a top-up is counted in "bond change" as curator capital, not as a gain). A fired vault is parked full range by the keeper.

## Table

Units are % of the vault's starting NAV unless noted. **Carry** is what the curator earned as free shares (excess over par and over the lazy twin, recoup excluded). **Bond paid out** is the gross sum of shortfalls the bond paid depositors over the week; **bond change** is the bond at the end minus the bond at the start minus top-ups, after hourly refills from later excess. **Curator net** = carry + bond change. **Net, % of bond** is net over the bond at risk (bond posted plus top-ups; 5% unless topped up). **Depositors vs par** is the lowest depositor value ÷ par over all 166 settlements, in basis points above par (every value is ≥ 0, within 1 bp of rounding), and the value at the last settlement.

| Week | Curator | Carry, % NAV | Carry, % bond | Bond paid out (gross), % NAV | Bond change, % NAV | Curator net, % NAV | Net, % of bond | Depositors vs par, lowest settle (bp) | Depositors vs par, last settle | Rebalances |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-10-10 | Patient (+-10%) | 0.00% | +0% | 1.98% | -0.09% | -0.09% | -2% | +0.07 | +1.05% | 0 |
| 2026-10-10 | Chaser (+-2%) | 0.03% | +1% | 8.51% | -1.50% | -1.47% | -29% | +0.36 | +0.33% | 9 |
| 2026-10-10 | SKILL-A vol-band re-centre | 0.01% | +0% | 6.89% | -3.45% | -3.44% | -54% | +0.45 | +0.46% | 38 |
| 2026-10-10 | SKILL-B regime width | 0.02% | +0% | 5.69% | -1.44% | -1.43% | -29% | +0.45 | +0.72% | 167 |
| 2026-10-10 | SKILL-C momentum lean | 0.01% | +0% | 5.05% | -0.83% | -0.81% | -16% | +0.45 | +0.52% | 33 |
| 2026-10-10 | SKILL-D spike widen | 0.02% | +0% | 5.82% | -2.45% | -2.44% | -49% | +0.19 | +0.29% | 213 |
| 2026-10-10 | SKILL-E wide re-centre | 0.01% | +0% | 3.19% | -0.23% | -0.22% | -4% | +0.45 | +0.60% | 12 |
| 2026-10-10 | ORACLE (foresight) | 0.86% | +17% | 0.62% | +0.05% | +0.91% | +18% | +6.70 | +25.97% | 167 |
| 2026-10-17 | Patient (+-10%) | 0.00% | +0% | 1.03% | -0.08% | -0.08% | -2% | +0.17 | +1.00% | 0 |
| 2026-10-17 | Chaser (+-2%) | 0.60% | +12% | 6.58% | -0.49% | +0.11% | +2% | +0.83 | +3.23% | 12 |
| 2026-10-17 | SKILL-A vol-band re-centre | 0.04% | +1% | 4.35% | -0.26% | -0.22% | -4% | +1.05 | +0.93% | 34 |
| 2026-10-17 | SKILL-B regime width | 0.03% | +1% | 5.96% | -1.18% | -1.16% | -23% | +1.05 | +0.27% | 166 |
| 2026-10-17 | SKILL-C momentum lean | 0.03% | +1% | 5.72% | -0.99% | -0.96% | -19% | +1.05 | +1.02% | 37 |
| 2026-10-17 | SKILL-D spike widen | 0.03% | +1% | 4.20% | -0.30% | -0.27% | -5% | +0.46 | +1.26% | 202 |
| 2026-10-17 | SKILL-E wide re-centre | 0.00% | +0% | 1.63% | -0.09% | -0.09% | -2% | +1.05 | +1.01% | 7 |
| 2026-10-17 | ORACLE (foresight) | 0.91% | +18% | 0.24% | +0.02% | +0.93% | +19% | +11.02 | +28.88% | 166 |
| 2026-10-24 | Patient (+-10%) | 0.03% | +1% | 5.52% | -0.01% | +0.03% | +1% | +0.01 | +2.07% | 0 |
| 2026-10-24 | Chaser (+-2%) (fired) | 0.13% | +3% | 9.13% | -5.00% | -4.87% | -97% | +0.06 | +8.29% | 7 |
| 2026-10-24 | SKILL-A vol-band re-centre (fired) | 0.02% | +0% | 9.20% | -5.00% | -4.98% | -100% | +0.00 | +7.58% | 32 |
| 2026-10-24 | SKILL-B regime width | 0.13% | +3% | 4.90% | +0.12% | +0.25% | +5% | +0.00 | +4.65% | 166 |
| 2026-10-24 | SKILL-C momentum lean (fired) | 0.03% | +1% | 9.59% | -5.00% | -4.97% | -99% | +0.00 | +7.34% | 38 |
| 2026-10-24 | SKILL-D spike widen | 0.61% | +10% | 6.46% | -1.33% | -0.72% | -11% | +0.00 | +4.93% | 200 |
| 2026-10-24 | SKILL-E wide re-centre (fired) | 0.95% | +19% | 12.96% | -5.00% | -4.05% | -81% | +0.00 | +3.61% | 2 |
| 2026-10-24 | ORACLE (foresight) | 1.31% | +26% | 1.03% | +0.08% | +1.39% | +28% | +16.14 | +37.13% | 166 |
| 2026-10-31 | Patient (+-10%) | 0.01% | +0% | 2.64% | +0.05% | +0.06% | +1% | +0.70 | +1.95% | 0 |
| 2026-10-31 | Chaser (+-2%) | 0.26% | +5% | 8.89% | -2.53% | -2.27% | -45% | +3.40 | +2.99% | 10 |
| 2026-10-31 | SKILL-A vol-band re-centre | 0.02% | +0% | 8.06% | -2.28% | -2.27% | -34% | +4.43 | +2.52% | 34 |
| 2026-10-31 | SKILL-B regime width | 0.07% | +1% | 6.40% | -2.06% | -2.00% | -29% | +4.43 | +6.82% | 166 |
| 2026-10-31 | SKILL-C momentum lean | 0.01% | +0% | 6.28% | -2.13% | -2.12% | -42% | +4.43 | +4.05% | 43 |
| 2026-10-31 | SKILL-D spike widen | 0.05% | +1% | 5.82% | -1.58% | -1.53% | -23% | +2.07 | +4.42% | 215 |
| 2026-10-31 | SKILL-E wide re-centre | 0.02% | +0% | 3.94% | -0.24% | -0.23% | -5% | +4.43 | +3.54% | 7 |
| 2026-10-31 | ORACLE (foresight) | 0.65% | +13% | 1.49% | +0.01% | +0.66% | +13% | +25.58 | +34.66% | 166 |
| 2026-11-07 | Patient (+-10%) (fired) | 0.03% | +1% | 10.23% | -4.72% | -4.70% | -94% | +0.45 | +0.14% | 0 |
| 2026-11-07 | Chaser (+-2%) | 0.08% | +1% | 11.57% | -2.88% | -2.80% | -46% | +2.21 | +0.65% | 9 |
| 2026-11-07 | SKILL-A vol-band re-centre | 0.03% | +1% | 6.63% | -1.61% | -1.58% | -32% | +2.88 | +0.81% | 28 |
| 2026-11-07 | SKILL-B regime width | 0.02% | +0% | 8.51% | -4.30% | -4.27% | -57% | +2.88 | +1.01% | 166 |
| 2026-11-07 | SKILL-C momentum lean | 0.03% | +1% | 7.45% | -1.83% | -1.80% | -36% | +2.88 | +0.81% | 28 |
| 2026-11-07 | SKILL-D spike widen | 0.01% | +0% | 8.47% | -4.45% | -4.44% | -59% | +1.37 | +0.47% | 206 |
| 2026-11-07 | SKILL-E wide re-centre | 0.01% | +0% | 7.12% | -3.35% | -3.34% | -54% | +2.88 | +0.81% | 9 |
| 2026-11-07 | ORACLE (foresight) | 1.01% | +20% | 2.55% | -0.35% | +0.65% | +13% | +10.61 | +24.28% | 166 |
| **5-week mean** | **Patient (+-10%)** | 0.01% | +0% | 4.28% | -0.97% | -0.95% | -19% | +0.01 (min) | +1.24% | 0 |
| **5-week mean** | **Chaser (+-2%)** | 0.22% | +4% | 8.94% | -2.48% | -2.26% | -43% | +0.06 (min) | +3.10% | 9 |
| **5-week mean** | **SKILL-A vol-band re-centre** | 0.02% | +0% | 7.02% | -2.52% | -2.50% | -45% | +0.00 (min) | +2.46% | 33 |
| **5-week mean** | **SKILL-B regime width** | 0.05% | +1% | 6.29% | -1.77% | -1.72% | -26% | +0.00 (min) | +2.69% | 166 |
| **5-week mean** | **SKILL-C momentum lean** | 0.02% | +0% | 6.82% | -2.16% | -2.13% | -43% | +0.00 (min) | +2.75% | 36 |
| **5-week mean** | **SKILL-D spike widen** | 0.14% | +2% | 6.15% | -2.02% | -1.88% | -29% | +0.00 (min) | +2.27% | 207 |
| **5-week mean** | **SKILL-E wide re-centre** | 0.20% | +4% | 5.77% | -1.78% | -1.59% | -29% | +0.00 (min) | +1.92% | 7 |
| **5-week mean** | **ORACLE (foresight)** | 0.95% | +19% | 1.19% | -0.04% | +0.91% | +18% | +6.70 (min) | +30.19% | 166 |


## Reading it

- **The oracle wins every week.** Carry +0.65% to +1.31% of NAV (+13% to +26% of the bond) in one week, bond change about zero (+0.05, +0.02, +0.08, +0.01, -0.35), depositors 24% to 37% above par at the last settlement. The size of that depositor number comes from ranges as narrow as one hour's high-to-low spread, which only foresight can set; it is not a forecast of anything anyone can run. What it shows is that the carry rule does pay for skill, and how much it pays at the ceiling.
- **No causal rule wins.** 0 of 5 weeks positive for A, C, D and E; 1 of 5 for B (+0.25% in the 138% vol week, its other four weeks -1.2% to -4.3%). Five-week means of curator net are -1.6% to -2.5% of NAV, about -26% to -45% of the bond a week; Patient is -0.95% (one fired week), Chaser -2.26%. Chaser's +0.11% in the Oct 17 week is its only positive week.
- **Why.** The lazy twin is the narrowest range the vault held all hour, credited with the pool's whole fee growth as if always in range. A rule that only places or re-centres a range cannot beat that: it earns fewer fees than its twin and eats the same impermanent loss, and the leverage costs the bond a shortfall every hour price moves (gross 4% to 13% of NAV a week for the ±1% to ±4% ranges, refilled only partly). Carry needs the vault to be positioned ahead of a move the twin sits through, which is a forecast, not a width.
- **For a would-be curator.** The numbers are the ceiling and the floor, not an estimate for a real curator. A curator with a real forecast edge, even a partial one, is paid 20% of what it adds over its own static range; one without it is paid nothing and the bond pays depositors for the miss. The guarantee holds either way: the lowest depositor value over par at any settlement was +0.00 bp (within rounding), never below.

## Limits

- Five weeks, one pool, one fee tier, one bond size (5%) and carry (20%); the ORACLE is a single point on the foresight scale. A partly-informed curator (right some hours, direction only) was not run, so the break-even amount of foresight is unmeasured.
- The five causal rules are the first five tried, not an exhaustive search; a better causal rule may exist. This is a finding that these do not win, not a proof that none can.
- The replay credits the vault with the pool's real fee growth per unit of liquidity along the real price path (as in every replay in this repo). A vault that is a large share of the pool would also change who captures fees and slippage; the ORACLE's very narrow ranges are the case where that matters most, so its absolute depositor figures are least reliable. Carry, which is measured against the vault's own twin, is less affected.
- Curator net ignores the curator's opportunity cost and the value changes of carry shares after they were earned (same convention as [curator-economics.md](curator-economics.md)).

## Reproduce

`V=v9 script/winning-curator.sh > rows.txt && python3 -I research/winning-curator/table.py rows.txt` replays all five weeks (about 30 s each) and prints this table. One week: `REPLAY_CSV=data/weeks/2026-10-31.csv forge test --match-contract WinningCuratorV9 -vv`. The test is skipped unless `REPLAY_CSV` is set, like `ReplayV9`, so the default `forge test` stays fast. It asserts: depositors at or above par at every settlement for every curator, the oracle earns carry above zero and is never fired, and each curator's carry equals the number in this table (pinned, the replay is deterministic).
