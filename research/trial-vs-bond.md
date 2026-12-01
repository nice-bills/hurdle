# Does a pre-deposit trial protect depositors? Trial filter vs Hurdle bond

**Answer in one line.** A 30-minute trial (the LostWax model) predicts nothing: passers beat par over the next 7 days 45.9% of the time, failers 47.3% (n = 1,581, difference -1.4 pp, 95% CI -6.5 to +3.6). Depositors who followed passers ended below par **54.1%** of the time (CI 51.1 to 57.2), versus 53.3% with no filter. The same positions under a 5% Hurdle bond: **4.3%** below par (CI 3.3 to 5.2).

**What the data does NOT support.** "Track records never predict." A 1-day trial and a repeat curator's previous result both do predict, with a real lift (1-day: +16.9 pp; previous position: +29.2 pp, by count). They still leave 49% (1-day) and 41% (repeat curator) of followers below par. Do not say trials are useless; say they are not protection.

Chart: [chart.png](trial-vs-bond/chart.png), [chart.svg](trial-vs-bond/chart.svg). Code and data: [trial-vs-bond/](trial-vs-bond/).

## Data and method

**Data (reused, nothing re-fetched).** The 2,151 non-JIT concentrated positions of [lp-vs-par.md](lp-vs-par.md): Uniswap v3 ETH/USDC 0.05%, three 30-day windows (down 2026-10-30, up 2026-08-01, flat 2025-12-14), 1,089 + 661 + 401 positions. The study's raw logs are cached in `lp-vs-par/.cache` (git-ignored, 95 MB). `extract.py` imports `lp_vs_par.py` unmodified, reuses its position matcher and fee-growth path, and rebuilds each position's time series offline (one stand-in for an archive call: a direct position's starting liquidity is taken as the smallest value that keeps its running liquidity non-negative). The result is committed as `series.csv.gz`, so everything after that runs from files in the repo.

**Time series.** For each position: open, +30 min, then every hour, then close. At each point: spot price, full-range fee growth since open, and the position's value (principal at that price plus fees earned so far, uncollected fees included). Par over any interval is the closed form of [benchmark-math.md](benchmark-math.md), per unit capital: `(2*s1 + dfg0*P1 + dfg1) * s0 / (2*P1)`.

**Rebuild check.** Final value rebuilt vs the study's outcome: median difference 0.0000 bp of deposit, p99 0.004 bp. Only 11 of 3,458 rows differ by more than 1 bp (positions that left fees uncollected, which the study excludes from collects). "Beat par over the whole life" agrees with the study for 99.7% of the 2,151 positions.

**Trial backtest.** Trial window W is 30 min, 1 day or 7 days. A position "passes" if its value gap vs par over [open, open+W] is >= 0 (no exact ties occurred). Later outcome: does a depositor who joins at open+W beat par over the next 7 days (primary) or the rest of the position's life? "Joins at W" means capital = the position's value at W and par restarts at W. Sample: positions that lived at least W + 1 h (so there is something to measure); JIT positions are excluded as in the study. The unit is the position. A second view uses the previous position of the same address as the "trial" (manager test). Base rate, conditional rates, lift (pass rate / base rate) and difference (pass minus fail) all carry 95% percentile bootstrap intervals (2,000 resamples of positions, seed fixed). Extra checks: capital weighting, size and regime cuts, bootstrap that resamples whole open-days or whole managers, and a permutation test that shuffles pass labels within window.

**Depositor comparison.** A depositor enters at the end of the trial (or at open when there is no trial) and leaves at close or after 7 days, whichever is first. Outcome vs par = depositor's ending value minus par's ending value, as a share of capital, where par is the hourly-chained benchmark Hurdle enforces (the first epoch is 30 min for 30-min trials). Against the one-shot par over the whole stay, the share below par moves by under 0.2 pp, so the choice does not matter.
- **No protection / LostWax model:** the depositor just rides the position.
- **Hurdle rules, hourly epochs.** Beat par: excess refills the bond up to past payouts, the curator takes 20% carry of the rest, depositors keep 80%. Miss par: the bond pays up to par. When the bond hits zero the curator is fired and the vault holds par (full range) from then on; the part of a miss the bond could not pay is the depositor's residual shortfall. Bond = B% of depositor capital, B in {2, 5, 10}.

## 1. Does passing a trial predict later outperformance?

Beat par in the next 7 days (or rest of life) after the trial, by count:

| trial | outcome window | n (pass / fail) | base rate | beat par after PASS | beat par after FAIL | lift (pass / base) | difference |
|---|---|---|---|---|---|---|---|
| 30min | next 7 days | 1581 (944 / 637) | 46.4% (44.0 to 48.8) | 45.9% (42.6 to 49.2) | 47.3% (43.5 to 51.0) | 0.99 (0.94 to 1.03) | -1.4 pp (-6.5 to +3.6) |
| 30min | rest of life | 1581 (944 / 637) | 42.0% (39.7 to 44.3) | 41.7% (38.6 to 44.9) | 42.4% (38.6 to 46.3) | 0.99 (0.94 to 1.04) | -0.6 pp (-5.9 to +4.3) |
| 1day | next 7 days | 788 (517 / 271) | 45.1% (41.6 to 48.7) | 50.9% (46.5 to 55.4) | 33.9% (28.4 to 39.8) | 1.13 (1.07 to 1.19) | +16.9 pp (+9.9 to +23.9) |
| 1day | rest of life | 788 (517 / 271) | 36.5% (33.1 to 39.7) | 40.2% (35.9 to 44.5) | 29.5% (24.2 to 34.9) | 1.10 (1.04 to 1.17) | +10.7 pp (+3.7 to +18.0) |
| 7day | next 7 days | 231 (146 / 85) | 38.1% (32.0 to 44.2) | 41.1% (33.3 to 49.0) | 32.9% (22.7 to 43.5) | 1.08 (0.95 to 1.21) | +8.2 pp (-5.2 to +21.5) |
| 7day | rest of life | 231 (146 / 85) | 28.1% (22.5 to 34.2) | 27.4% (20.5 to 34.8) | 29.4% (20.0 to 39.2) | 0.97 (0.81 to 1.12) | -2.0 pp (-14.0 to +9.7) |

Reading it:
- **30 minutes: no signal.** Lift 0.99 (0.94 to 1.03). A random label gives a difference this large or larger 80% of the time (permutation p = 0.80).
- **1 day: a real but modest signal.** 50.9% vs 33.9% (difference +16.9 pp, 9.9 to 23.9; permutation p = 0.001). It survives day-clustered (7.2 to 25.1) and manager-clustered (10.6 to 24.2) bootstraps and holds in the down and rise windows (flat is too small to tell).
- **7 days: inconclusive.** Only 231 positions; the interval spans zero in both outcome definitions.
- **Capital-weighted, the signal is gone or reversed**, with intervals so wide a few large positions decide it:

| trial (next 7 days) | base | after PASS | after FAIL | difference |
|---|---|---|---|---|
| 30min | 46.7% (31.2 to 62.1) | 48.8% (26.3 to 70.3) | 42.5% (28.4 to 57.1) | +6.4 pp (-20.7 to +33.0) |
| 1day | 40.0% (18.1 to 66.2) | 34.9% (10.8 to 69.7) | 56.7% (27.8 to 78.0) | -21.7 pp (-56.6 to +23.7) |
| 7day | 28.0% (5.3 to 79.9) | 17.3% (2.0 to 77.8) | 75.5% (11.0 to 92.3) | -58.1 pp (-84.4 to +45.6) |

- **Size cut.** Among deposits of $10k or more, the 30-minute trial is *negatively* related to later outperformance (-10.0 pp, -18.1 to -2.5). Possibly noise (several cuts were tried), but there is no sign of a benefit for big money.

Cuts (difference, pass minus fail, next 7 days):

| cut | 30-min: n (pass) , diff | 1-day: n (pass), diff | 7-day: n (pass), diff |
|---|---|---|---|
| deposit>=1k | 1101 (656), -0.6 pp (-6.1 to +5.4) | 481 (329), +19.0 pp (+9.9 to +27.8) | 132 (85), +1.5 pp (-15.7 to +18.8) |
| deposit>=10k | 657 (385), -10.0 pp (-18.1 to -2.5) | 224 (155), +5.1 pp (-9.4 to +17.9) | 55 (39), +8.3 pp (-18.1 to +33.7) |
| two-sided | 1117 (673), -0.3 pp (-6.3 to +5.6) | 638 (435), +20.2 pp (+12.2 to +27.9) | 203 (129), +9.4 pp (-5.0 to +22.0) |
| one-sided | 464 (271), -4.2 pp (-12.9 to +5.2) | 150 (82), +4.2 pp (-11.6 to +20.3) | 28 (17), -1.1 pp (-39.8 to +35.4) |
| window=down | 778 (458), -2.7 pp (-9.5 to +4.8) | 342 (211), +13.2 pp (+3.5 to +22.8) | 80 (39), +3.8 pp (-14.9 to +23.6) |
| window=rise | 541 (324), -2.7 pp (-11.6 to +5.4) | 286 (178), +18.2 pp (+6.9 to +29.5) | 97 (61), -2.8 pp (-24.1 to +17.6) |
| window=flat | 262 (162), +3.4 pp (-9.0 to +15.8) | 160 (128), +7.8 pp (-11.3 to +26.6) | 54 (46), +8.7 pp (-31.0 to +49.4) |

Clustered intervals and permutation p-values (next 7 days, difference): 30-min day-cluster -1.4 pp (-6.9 to +4.0), manager-cluster -1.4 pp (-6.4 to +5.1); 1-day day-cluster +16.9 pp (+7.2 to +25.1), manager-cluster +16.9 pp (+10.6 to +24.2); 7-day day-cluster +8.2 pp (-8.4 to +25.3), manager-cluster +8.2 pp (-4.8 to +21.2).

**Repeat curators (previous result as the trial).** 704 addresses opened positions; 210 opened two or more, 152 give usable consecutive pairs (previous position closed before the next opened, both at least 1 h). n = 608 pairs: 244 follow a pass, 364 a miss. Beat par over the whole next position: **58.6%** (51.9 to 65.1) after a pass vs **29.4%** (24.9 to 34.1) after a miss; base 41.1% (37.2 to 45.1); lift 1.43 (1.31 to 1.55); difference +29.2 pp (+21.2 to +37.0), manager-cluster +20.1 to +39.4, day-cluster +21.1 to +35.9. Capital-weighted it is +13.8 pp (-22.3 to +45.9): not distinguishable from zero. This is the strongest "track record" signal in the data, and it is not LostWax's trial: it is a real position's past result. Even so, 41% of those who follow a passing manager end below par.

Why some signal exists at all: a position's gap vs par has persistent causes (one-sided range orders keep their direction, narrow ranges keep their exposure, bots repeat the same strategy), so it autocorrelates. That is persistence of exposure, not proof of skill, and a market-wide shock hits both periods; the clustered checks above only partly address it.

## 2. Depositor outcomes: followers of trial-passers vs Hurdle

Primary comparison, 7-day horizon, count-weighted. "Mean" and "median" are outcome minus par as a share of capital; "p10" is the 10th percentile (a bad outcome); "share below par" is the share ending below par. Intervals are 95% bootstrap (median CI not shown, it is about 0.00%).

**Depositors who followed positions that passed the 30-minute trial (n = 944):**

| depositors who | n | mean vs par (CI) | median | p10 (CI) | share below par (CI) | below par, capital-weighted | mean shortfall when below | p95 shortfall |
|---|---|---|---|---|---|---|---|---|
| passed 30-min trial, enter at +30min, horizon 7d / NO protection | 944 | -0.52% (-0.66 to -0.40) | -0.03% | -2.46% (-2.76 to -2.07) | **54.1%** (51.1 to 57.2) | 51.2% | 1.48% | 3.96% |
| passed 30-min trial, enter at +30min, horizon 7d / Hurdle 2% bond | 944 | 0.26% (0.22 to 0.31) | 0.14% | -0.15% (-0.26 to -0.06) | **13.1%** (11.0 to 15.4) | 15.0% | 0.72% | 0.63% |
| passed 30-min trial, enter at +30min, horizon 7d / Hurdle 5% bond | 944 | 0.37% (0.32 to 0.42) | 0.17% | 0.00% (0.00 to 0.00) | **4.0%** (2.9 to 5.4) | 1.2% | 0.90% | 0.00% |
| passed 30-min trial, enter at +30min, horizon 7d / Hurdle 10% bond | 944 | 0.41% (0.37 to 0.46) | 0.17% | 0.00% (0.00 to 0.00) | **0.6%** (0.2 to 1.2) | 0.0% | 0.26% | 0.00% |

**Same view for everyone, with no trial (n = 1,644):**

| depositors who | n | mean vs par (CI) | median | p10 (CI) | share below par (CI) | below par, capital-weighted | mean shortfall when below | p95 shortfall |
|---|---|---|---|---|---|---|---|---|
| all positions, enter at open (no trial), horizon 7d / NO protection | 1644 | -0.55% (-0.65 to -0.46) | -0.02% | -2.63% (-2.96 to -2.30) | **53.3%** (50.9 to 55.7) | 54.0% | 1.56% | 4.25% |
| all positions, enter at open (no trial), horizon 7d / Hurdle 2% bond | 1644 | 0.28% (0.24 to 0.31) | 0.15% | -0.18% (-0.25 to -0.12) | **14.8%** (13.1 to 16.5) | 12.2% | 0.63% | 0.55% |
| all positions, enter at open (no trial), horizon 7d / Hurdle 5% bond | 1644 | 0.38% (0.34 to 0.42) | 0.17% | 0.00% (0.00 to 0.00) | **4.3%** (3.3 to 5.2) | 1.1% | 0.87% | 0.00% |
| all positions, enter at open (no trial), horizon 7d / Hurdle 10% bond | 1644 | 0.43% (0.39 to 0.46) | 0.18% | 0.00% (0.00 to 0.01) | **0.7%** (0.4 to 1.2) | 0.0% | 0.37% | 0.00% |

**Followers of 1-day passers (n = 517):**

| depositors who | n | mean vs par (CI) | median | p10 (CI) | share below par (CI) | below par, capital-weighted | mean shortfall when below | p95 shortfall |
|---|---|---|---|---|---|---|---|---|
| passed 1-day trial, enter at +1d, horizon 7d / NO protection | 517 | -0.62% (-0.84 to -0.42) | 0.01% | -3.08% (-3.71 to -2.41) | **49.1%** (45.1 to 53.4) | 65.1% | 2.08% | 4.78% |
| passed 1-day trial, enter at +1d, horizon 7d / Hurdle 2% bond | 517 | 0.34% (0.26 to 0.41) | 0.19% | -0.20% (-0.35 to -0.11) | **16.4%** (13.2 to 19.7) | 24.0% | 0.66% | 0.62% |
| passed 1-day trial, enter at +1d, horizon 7d / Hurdle 5% bond | 517 | 0.47% (0.40 to 0.55) | 0.25% | 0.00% (0.00 to 0.02) | **4.8%** (3.1 to 6.8) | 0.7% | 1.01% | 0.00% |
| passed 1-day trial, enter at +1d, horizon 7d / Hurdle 10% bond | 517 | 0.52% (0.46 to 0.60) | 0.26% | 0.01% (0.00 to 0.03) | **1.9%** (0.8 to 3.1) | 0.0% | 0.44% | 0.00% |

**Rest of life instead of 7 days (30-min passers, n = 944; all positions, n = 1,644):**

| depositors who | n | mean vs par (CI) | median | p10 (CI) | share below par (CI) | below par, capital-weighted | mean shortfall when below | p95 shortfall |
|---|---|---|---|---|---|---|---|---|
| passed 30-min trial, enter at +30min, rest of life / NO protection | 944 | -0.92% (-1.10 to -0.76) | -0.10% | -3.57% (-4.05 to -2.98) | **58.3%** (55.0 to 61.4) | 64.8% | 1.99% | 6.19% |
| passed 30-min trial, enter at +30min, rest of life / Hurdle 2% bond | 944 | 0.23% (0.18 to 0.29) | 0.13% | -0.30% (-0.43 to -0.18) | **15.9%** (13.8 to 18.1) | 28.3% | 0.80% | 0.92% |
| passed 30-min trial, enter at +30min, rest of life / Hurdle 5% bond | 944 | 0.37% (0.32 to 0.43) | 0.16% | 0.00% (0.00 to 0.00) | **5.3%** (3.9 to 6.7) | 1.3% | 0.95% | 0.05% |
| passed 30-min trial, enter at +30min, rest of life / Hurdle 10% bond | 944 | 0.44% (0.40 to 0.49) | 0.18% | 0.00% (0.00 to 0.00) | **1.3%** (0.6 to 2.0) | 0.1% | 0.33% | 0.00% |

What this says:
- **No protection / trial:** the typical depositor is about even with par (median -0.03%) but the average one is behind (-0.52%), and the bottom tenth lose 2.5% or more of capital to par in at most a week. 54% finish below par. A failed trial (52.7%) is no worse than a passed one.
- **Hurdle:** a 5% bond cuts the share below par to 4.3% (all) and 4.0% (30-min passers), and the average shortfall when it happens is 0.9% of capital, versus 1.6% unprotected. 10% bond: 0.7%. 2% bond: 14.8%, so a 2% bond is not enough.
- **Hurdle does not reach zero.** At 5%, the 4.3% below par are positions whose bond ran out before the miss ended (6.8% were fired); they lose up to 3.7% of capital to par (max), p99 1.5%. This is the "what if the bond runs out" case, quantified in section 3.
- **Capital-weighted** the share below par under a 5% bond is only 1.1%: the positions that exhaust bonds hold little of the capital.
- **7-day trial passers do worst:** 58.9% below par unprotected (n = 146), possibly because the survivors are the long, exposed positions (not tested); even a 5% bond leaves 15.1% below par there.

Cost side, honest: under the 5% bond the average gross payout (before refills) is 2.9% of capital per position within 7 days (section 3), over half of the whole bond, because typical LP positions miss par. Hurdle protects depositors by making the curator pay; a curator running these average strategies would be burning their bond. That is by design but it means good curators, not average LPs, are Hurdle's supply side.

## 3. Bond sizing: what if the bond runs out?

All positions, enter at open, 7-day horizon (n = 1,644, 92,180 hourly epochs). Unprotected shortfall vs par at the end of the stay: p95 = 4.25% of capital, p99 = 9.22%. "Fully covered" = the depositor ends at or above par.

| bond B | positions fully covered | (capital-weighted) | curator fired | shortfall epochs fully covered | p95 residual shortfall after bond | p99 residual | max residual | p95 gross bond draw (cumulative, before refills) | p95 peak bond drawdown | mean bond paid |
|---|---|---|---|---|---|---|---|---|---|---|
| 2% | 75.7% | 83.3% | 24.3% | 98.80% (33,372 of 92,180 epochs short) | 0.81% | 2.18% | 3.36% | 6.3% | 2.0% | 1.95% |
| 5% | 93.2% | 97.6% | 6.8% | 99.71% (39,111 of 92,180 epochs short) | 0.15% | 1.47% | 3.70% | 11.0% | 5.0% | 2.87% |
| 10% | 99.0% | 100.0% | 1.0% | 99.96% (41,248 of 92,180 epochs short) | 0.00% | 0.00% | 1.02% | 13.9% | 5.9% | 3.29% |

Columns: **fully covered** is the share of positions that never ended below par; **shortfall epochs fully covered** is, among hourly epochs where the position missed par, the share the bond could pay in full at that moment; **residual** is what the depositor still lost to par after the bond; **gross bond draw** is the sum of all hourly misses (before refills from later outperformance), p95 across positions; **peak drawdown** is the deepest the bond got, as a share of capital (p95 equals B when more than 5% of positions emptied it).

Other populations (same columns):

**30-minute passers, 7 days (n = 944; unprotected p95 shortfall 3.96%, p99 9.58%)**

| bond B | positions fully covered | (capital-weighted) | curator fired | shortfall epochs fully covered | p95 residual shortfall after bond | p99 residual | max residual | p95 gross bond draw (cumulative, before refills) | p95 peak bond drawdown | mean bond paid |
|---|---|---|---|---|---|---|---|---|---|---|
| 2% | 77.6% | 81.4% | 22.4% | 98.88% (18,914 of 51,650 epochs short) | 0.82% | 2.19% | 3.36% | 6.1% | 2.0% | 1.86% |
| 5% | 94.1% | 97.9% | 5.9% | 99.74% (21,696 of 51,650 epochs short) | 0.10% | 1.60% | 3.69% | 10.2% | 5.0% | 2.64% |
| 10% | 98.9% | 100.0% | 1.1% | 99.96% (22,674 of 51,650 epochs short) | 0.00% | 0.00% | 0.63% | 12.7% | 5.5% | 2.99% |

**All positions, rest of life (n = 1,644; unprotected p95 shortfall 6.71%, p99 12.24%)**

| bond B | positions fully covered | (capital-weighted) | curator fired | shortfall epochs fully covered | p95 residual shortfall after bond | p99 residual | max residual | p95 gross bond draw (cumulative, before refills) | p95 peak bond drawdown | mean bond paid |
|---|---|---|---|---|---|---|---|---|---|---|
| 2% | 70.1% | 70.9% | 29.9% | 98.82% (41,705 of 122,035 epochs short) | 1.25% | 2.44% | 3.54% | 8.1% | 2.0% | 2.26% |
| 5% | 88.8% | 95.2% | 11.2% | 99.63% (49,661 of 122,035 epochs short) | 0.44% | 2.63% | 4.85% | 13.9% | 5.0% | 3.51% |
| 10% | 97.1% | 97.9% | 2.9% | 99.91% (53,995 of 122,035 epochs short) | 0.00% | 0.39% | 1.02% | 19.6% | 8.4% | 4.35% |

Reading it: a 5% bond covers 93% of positions fully (98% by capital) and 99.7% of individual missed hours. A 10% bond covers 99%. With a 5% bond, the p95 residual shortfall is 0.15% of capital and the worst case is 3.7%. If depositors stay for the whole life of the position instead of a week, coverage falls (5%: 88.8%, 10%: 97.1%) because longer stays accumulate more misses.

## 4. Attacking my own result

Share below par, 7-day horizon (all positions n / 30-min passers n; "no protection" and "Hurdle 5%" for everyone, then for passers):

| cut | n all / passers | no protection, all | no protection, passers | Hurdle 5%, all | Hurdle 5%, passers |
|---|---|---|---|---|---|
| deposit>=1k | 1151 / 656 | 54.6% | 55.2% | 3.2% | 3.0% |
| deposit>=10k | 688 / 385 | 54.9% | 57.4% | 1.6% | 2.1% |
| window=down | 821 / 458 | 58.0% | 59.6% | 3.8% | 2.8% |
| window=rise | 555 / 324 | 55.3% | 56.2% | 7.0% | 7.7% |
| window=flat | 268 / 162 | 34.7% | 34.6% | 0.0% | 0.0% |
| two-sided only | 1145 / 673 | 52.8% | 52.7% | 5.0% | 4.9% |

- Different windows: the three regimes agree on the ordering (the flat month has fewer losers, 35%, and Hurdle drives it to 0%; the rising month is the hardest for Hurdle, 7%).
- Capital weighting, deposits >= $1k and >= $10k, and two-sided only: the passers are never meaningfully better than everyone, and a 5% bond brings every cut to 8% or below (0.0% to 7.7%).
- Different trial windows: 1 day and 7 days change the story only a little for protection (49% and 59% below par) while the prediction result changes (1 day predicts, 30 min does not).
- Different outcome definitions (next 7 days vs rest of life, one-shot vs chained par): same conclusion.
- Ties: none at the trial boundary, so >= vs > does not matter.

## Caveats

1. **Survivorship.** Positions had to open and close inside a 30-day window with a single add and remove (see lp-vs-par.md caveat 1), and must live at least W + 1 h to enter the trial test. A 30-min trial sample drops the 2,151 - 1,581 = 570 positions shorter than 1.5 h; the 7-day sample is 231 positions, the long-lived ones. Results are for positions of that type.
2. **One pair, v3, not v4.** All ETH/USDC 0.05% on Uniswap v3 mainnet. Other pairs, fee tiers and v4 hooks are untested.
3. **These are not curators.** The positions were not run under Hurdle's incentives. A curator who posts a bond would behave differently (tighter risk, or more reckless). Treat the Hurdle numbers as "what a bond would have done for these outcomes", not a forecast.
4. **Epoch and payout model.** Hourly epochs; the curator is fired the moment the bond reaches zero (the deployed contract fires when a miss leaves the bond below half the minimum bond, which is earlier). After firing the vault is assumed to hold exact par with no swap cost. Gas, swap costs and slippage ignored for the position, par and the bond payouts. The 20% carry is included for the depositors' side. A bond payout that fires the curator loses a part of the shortfall that is counted as residual.
5. **Fee cap.** Par here is uncapped, as in the study. On-chain par credits at most 80% APR of fees ([fee-cap.md](fee-cap.md)), which does not bind on the replay weeks but binds in some hours of volatile weeks; there par would be slightly lower, so the guarantee slightly weaker and bond draws slightly smaller.
6. **Positions, not people.** One economic LP can hold several NFTs; a "manager" is the opening address (direct owner, or the NFT's first holder), so vault and bot internals are included. 704 addresses, 210 with repeat positions.
7. **Multiple cuts.** The cuts and window comparisons were examined after seeing the main results; treat single cut results (for example the negative -10.0 pp at >= $10k) as hypotheses.
8. **Bootstrap treats positions as independent.** Market-wide moves link them; the day-clustered intervals widen modestly but do not change any conclusion. Capital-weighted intervals are very wide because a handful of positions hold most of the capital.
9. **Not tested:** a trial that is gamed (picking a calm half hour), which the paper trial is exposed to; the data here has no strategic selection.

## Headline sentences (supported by the data)

1. "A 30-minute trial does not protect depositors: curators who passed one beat the passive LP over the next week 46% of the time, the same as those who failed (47%), and 54% of depositors who followed them ended below par."
2. "Even a day-long trial leaves half of depositors below par (49%). A trial filters at the door; it does nothing once money is in."
3. "On the same 1,644 real positions, a 5% bond would have cut depositors ending below par from 53% to 4%, and a 10% bond to under 1%. The 4% is the case where the bond runs out, and we show it."

Do not claim: that trials never predict (a 1-day trial and a repeat curator's last result do, by count), that Hurdle gets to 0% below par, or that the numbers apply beyond ETH/USDC on v3 over these three months.

## Reproduce

```
python3 -I research/trial-vs-bond/extract.py    # about 30 s, reads lp-vs-par/.cache, writes series.csv.gz and positions.csv
python3 -I research/trial-vs-bond/analysis.py   # about 1 min, writes results.json
python3 -I research/trial-vs-bond/chart.py      # writes chart.svg and chart.png (PNG needs rsvg-convert)
```

Python 3.14 standard library plus `requests` (imported by lp_vs_par.py, never called). No numpy, no network. `analysis.py` and `chart.py` need only the committed `series.csv.gz`, `positions.csv` and `results.json`; `extract.py` needs the git-ignored `lp-vs-par/.cache` (rebuild it with the commands in lp-vs-par.md).
