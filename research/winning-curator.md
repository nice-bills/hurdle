# Does a skilled curator win under v10?

**Short answer.** Only with foresight, still. v10 made the carry hurdle fair, and the oracle's carry roughly doubled. The five causal rules, Patient and Chaser did not improve, because their losses come from the bond paying shortfalls to depositors, not from the hurdle. Depositors were at or above par at every hourly settlement, for every curator, every week (lowest +0.00 bp, within rounding).

## What changed from v9

v9 credited the carry hurdle (the "lazy twin") with the pool-wide fee growth, as if the twin were always in range. v10 credits only the fees the twin's range actually earned (fee growth inside its range), capped at the pool-wide growth. See [v10-design.md](v10-design.md).

## v9 vs v10: curator net, % of starting NAV per week

Carry plus bond change. Same five real weeks, same harness, same curators ($1M, 5% bond, 20% carry, hourly settle). Each cell: v9 → **v10**. The rules are described in [winning-curator-v9.md](winning-curator-v9.md).

| Curator | 10-10 | 10-17 | 10-24 | 10-31 | 11-07 | mean |
|---|---|---|---|---|---|---|
| ORACLE (foresight) | +0.91% → **+1.82%** | +0.93% → **+2.01%** | +1.39% → **+3.00%** | +0.66% → **+1.49%** | +0.65% → **+1.67%** | +0.91% → **+2.00%** |
| SKILL-A vol-band re-centre | -3.44% → **-3.44%** | -0.22% → **-0.22%** | -4.98% → **-4.97%** (fired) | -2.27% → **-2.27%** | -1.58% → **-1.58%** | -2.50% → **-2.50%** |
| SKILL-B regime width | -1.43% → **-1.43%** | -1.16% → **-1.16%** | +0.25% → **+0.26%** | -2.00% → **-1.88%** | -4.27% → **-4.27%** | -1.72% → **-1.69%** |
| SKILL-C momentum lean | -0.81% → **-0.81%** | -0.96% → **-0.96%** | -4.97% → **-4.97%** (fired) | -2.12% → **-2.07%** | -1.80% → **-1.80%** | -2.13% → **-2.12%** |
| SKILL-D spike widen | -2.44% → **-2.44%** | -0.27% → **-0.27%** | -0.72% → **-0.71%** | -1.53% → **-1.50%** | -4.44% → **-4.44%** | -1.88% → **-1.87%** |
| SKILL-E wide re-centre | -0.22% → **-0.22%** | -0.09% → **-0.09%** | -4.05% → **-4.05%** (fired) | -0.23% → **-0.23%** | -3.34% → **-3.34%** | -1.59% → **-1.59%** |
| Patient (+-10%) | -0.09% → **-0.09%** | -0.08% → **-0.08%** | +0.03% → **+0.03%** | +0.06% → **+0.06%** | -4.70% → **-4.70%** (fired) | -0.95% → **-0.95%** |
| Chaser (+-2%) | -1.47% → **-1.47%** | +0.11% → **+0.12%** | -4.87% → **-4.87%** (fired) | -2.27% → **-2.27%** | -2.80% → **-2.80%** | -2.26% → **-2.26%** |

- **Oracle:** +0.65% to +1.39% a week under v9, +1.49% to +3.00% under v10 (carry went from +13% to +26% of the bond to +29% to +58%). Depositors were still 23% to 35% above par at the last settlement.
- **Causal rules (A to E):** positive in 0 or 1 of 5 weeks, as before (B in the Oct 24 week, +0.26%). Five-week means are -1.6% to -2.5%, unchanged to within 0.05 points. Patient is positive in 2 of 5 weeks by 0.03% to 0.06% (noise), Chaser in 1 (+0.12%).
- **Why the causal rules did not move:** their carry was already near zero (0.02% to 0.20% of NAV on average). The rest of their net is the bond change: gross shortfalls of 4% to 13% of NAV a week for the tighter ranges. A fairer hurdle only raises carry for a curator that beats par by a wide margin, and only the oracle does.
- **So there is no README claim.** The result does not support "causal curators profit", so it stays in this file.

## Full v10 table

Units: % of starting NAV unless noted. Columns as in [winning-curator-v9.md](winning-curator-v9.md).

| Week | Curator | Carry, % NAV | Carry, % bond | Bond paid out (gross), % NAV | Bond change, % NAV | Curator net, % NAV | Net, % of bond | Depositors vs par, lowest settle (bp) | Depositors vs par, last settle | Rebalances |
|---|---|---|---|---|---|---|---|---|---|---|
| 2026-10-10 | Patient (+-10%) | 0.00% | +0% | 1.98% | -0.09% | -0.09% | -2% | +0.07 | +1.05% | 0 |
| 2026-10-10 | Chaser (+-2%) | 0.03% | +1% | 8.51% | -1.50% | -1.47% | -29% | +0.36 | +0.33% | 9 |
| 2026-10-10 | SKILL-A vol-band re-centre | 0.01% | +0% | 6.89% | -3.45% | -3.44% | -54% | +0.45 | +0.46% | 38 |
| 2026-10-10 | SKILL-B regime width | 0.02% | +0% | 5.69% | -1.44% | -1.43% | -29% | +0.45 | +0.72% | 167 |
| 2026-10-10 | SKILL-C momentum lean | 0.01% | +0% | 5.05% | -0.83% | -0.81% | -16% | +0.45 | +0.52% | 33 |
| 2026-10-10 | SKILL-D spike widen | 0.02% | +0% | 5.82% | -2.45% | -2.44% | -49% | +0.19 | +0.29% | 213 |
| 2026-10-10 | SKILL-E wide re-centre | 0.01% | +0% | 3.19% | -0.23% | -0.22% | -4% | +0.45 | +0.60% | 12 |
| 2026-10-10 | ORACLE (foresight) | 1.77% | +35% | 0.61% | +0.05% | +1.82% | +36% | +6.70 | +24.96% | 167 |
| 2026-10-17 | Patient (+-10%) | 0.00% | +0% | 1.03% | -0.08% | -0.08% | -2% | +0.17 | +1.00% | 0 |
| 2026-10-17 | Chaser (+-2%) | 0.60% | +12% | 6.58% | -0.49% | +0.12% | +2% | +0.83 | +3.22% | 12 |
| 2026-10-17 | SKILL-A vol-band re-centre | 0.04% | +1% | 4.35% | -0.26% | -0.22% | -4% | +1.05 | +0.93% | 34 |
| 2026-10-17 | SKILL-B regime width | 0.03% | +1% | 5.96% | -1.18% | -1.16% | -23% | +1.05 | +0.27% | 166 |
| 2026-10-17 | SKILL-C momentum lean | 0.03% | +1% | 5.72% | -0.99% | -0.96% | -19% | +1.05 | +1.02% | 37 |
| 2026-10-17 | SKILL-D spike widen | 0.03% | +1% | 4.20% | -0.30% | -0.27% | -5% | +0.46 | +1.26% | 202 |
| 2026-10-17 | SKILL-E wide re-centre | 0.00% | +0% | 1.63% | -0.09% | -0.09% | -2% | +1.05 | +1.01% | 7 |
| 2026-10-17 | ORACLE (foresight) | 1.98% | +40% | 0.24% | +0.02% | +2.01% | +40% | +11.02 | +27.68% | 166 |
| 2026-10-24 | Patient (+-10%) | 0.03% | +1% | 5.52% | -0.01% | +0.03% | +1% | +0.01 | +2.07% | 0 |
| 2026-10-24 | Chaser (+-2%) (fired) | 0.13% | +3% | 9.13% | -5.00% | -4.87% | -97% | +0.06 | +8.29% | 7 |
| 2026-10-24 | SKILL-A vol-band re-centre (fired) | 0.03% | +1% | 9.20% | -5.00% | -4.97% | -99% | +0.00 | +7.57% | 32 |
| 2026-10-24 | SKILL-B regime width | 0.14% | +3% | 4.90% | +0.12% | +0.26% | +5% | +0.00 | +4.64% | 166 |
| 2026-10-24 | SKILL-C momentum lean (fired) | 0.03% | +1% | 9.59% | -5.00% | -4.97% | -99% | +0.00 | +7.34% | 38 |
| 2026-10-24 | SKILL-D spike widen | 0.62% | +10% | 6.46% | -1.33% | -0.71% | -11% | +0.00 | +4.92% | 200 |
| 2026-10-24 | SKILL-E wide re-centre (fired) | 0.95% | +19% | 12.96% | -5.00% | -4.05% | -81% | +0.00 | +3.61% | 2 |
| 2026-10-24 | ORACLE (foresight) | 2.92% | +58% | 1.02% | +0.08% | +3.00% | +60% | +16.14 | +35.35% | 166 |
| 2026-10-31 | Patient (+-10%) | 0.01% | +0% | 2.64% | +0.05% | +0.06% | +1% | +0.70 | +1.95% | 0 |
| 2026-10-31 | Chaser (+-2%) | 0.26% | +5% | 8.89% | -2.53% | -2.27% | -45% | +3.40 | +2.99% | 10 |
| 2026-10-31 | SKILL-A vol-band re-centre | 0.02% | +0% | 8.06% | -2.28% | -2.27% | -34% | +4.43 | +2.52% | 34 |
| 2026-10-31 | SKILL-B regime width | 0.18% | +3% | 6.39% | -2.06% | -1.88% | -27% | +4.43 | +6.70% | 166 |
| 2026-10-31 | SKILL-C momentum lean | 0.06% | +1% | 6.28% | -2.13% | -2.07% | -41% | +4.43 | +4.00% | 43 |
| 2026-10-31 | SKILL-D spike widen | 0.09% | +1% | 5.82% | -1.58% | -1.50% | -23% | +2.07 | +4.39% | 215 |
| 2026-10-31 | SKILL-E wide re-centre | 0.02% | +0% | 3.94% | -0.24% | -0.23% | -5% | +4.43 | +3.54% | 7 |
| 2026-10-31 | ORACLE (foresight) | 1.47% | +29% | 1.48% | +0.01% | +1.49% | +30% | +25.58 | +33.75% | 166 |
| 2026-11-07 | Patient (+-10%) (fired) | 0.03% | +1% | 10.23% | -4.72% | -4.70% | -94% | +0.45 | +0.14% | 0 |
| 2026-11-07 | Chaser (+-2%) | 0.08% | +1% | 11.57% | -2.88% | -2.80% | -46% | +2.21 | +0.65% | 9 |
| 2026-11-07 | SKILL-A vol-band re-centre | 0.03% | +1% | 6.63% | -1.61% | -1.58% | -32% | +2.88 | +0.81% | 28 |
| 2026-11-07 | SKILL-B regime width | 0.03% | +0% | 8.51% | -4.30% | -4.27% | -57% | +2.88 | +1.01% | 166 |
| 2026-11-07 | SKILL-C momentum lean | 0.03% | +1% | 7.45% | -1.83% | -1.80% | -36% | +2.88 | +0.81% | 28 |
| 2026-11-07 | SKILL-D spike widen | 0.01% | +0% | 8.47% | -4.45% | -4.44% | -59% | +1.37 | +0.47% | 206 |
| 2026-11-07 | SKILL-E wide re-centre | 0.01% | +0% | 7.12% | -3.35% | -3.34% | -54% | +2.88 | +0.81% | 9 |
| 2026-11-07 | ORACLE (foresight) | 2.01% | +40% | 2.53% | -0.34% | +1.67% | +33% | +10.61 | +23.22% | 166 |
| **5-week mean** | **Patient (+-10%)** | 0.01% | +0% | 4.28% | -0.97% | -0.95% | -19% | +0.01 (min) | +1.24% | 0 |
| **5-week mean** | **Chaser (+-2%)** | 0.22% | +4% | 8.94% | -2.48% | -2.26% | -43% | +0.06 (min) | +3.10% | 9 |
| **5-week mean** | **SKILL-A vol-band re-centre** | 0.02% | +0% | 7.02% | -2.52% | -2.50% | -45% | +0.00 (min) | +2.46% | 33 |
| **5-week mean** | **SKILL-B regime width** | 0.08% | +1% | 6.29% | -1.77% | -1.69% | -26% | +0.00 (min) | +2.67% | 166 |
| **5-week mean** | **SKILL-C momentum lean** | 0.03% | +1% | 6.82% | -2.16% | -2.12% | -42% | +0.00 (min) | +2.74% | 36 |
| **5-week mean** | **SKILL-D spike widen** | 0.15% | +2% | 6.15% | -2.02% | -1.87% | -29% | +0.00 (min) | +2.27% | 207 |
| **5-week mean** | **SKILL-E wide re-centre** | 0.20% | +4% | 5.77% | -1.78% | -1.59% | -29% | +0.00 (min) | +1.92% | 7 |
| **5-week mean** | **ORACLE (foresight)** | 2.03% | +41% | 1.18% | -0.03% | +2.00% | +40% | +6.70 (min) | +28.99% | 166 |

## Limits

- Five weeks, one pool, one fee tier, one bond size and carry. The oracle is a single point on the foresight scale; the break-even amount of foresight is unmeasured.
- The five causal rules are the first five tried, not a search.
- The replay credits the vault with the pool's real fee growth per unit of liquidity along the real path. The oracle's very narrow ranges are where that matters most, so its absolute depositor figures are least reliable.
- v10 reads the twin's inside growth live, so a same-block wash can raise the hurdle, never above v9's, and only by paying fees that cost more than the carry it saves ([v10-design.md](v10-design.md)).

## Reproduce

`script/winning-curator.sh > rows.txt && python3 -I research/winning-curator/table.py rows.txt` (about 30 s a week; `V=v9` for the earlier numbers). One week: `REPLAY_CSV=data/weeks/2026-10-31.csv forge test --match-contract WinningCuratorV10 -vv`. It is skipped unless `REPLAY_CSV` is set. It asserts depositors at or above par at every settlement, the oracle earns carry and is not fired, and every curator's carry equals the pinned number.
