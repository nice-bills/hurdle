# Curator economics: what a curator earns on its bond

**Question.** The curator is the side that must opt in. Does the carry repay the cost of locking a 5% bond that can be spent on shortfalls?

**Short answer.** Not on its own. A wide, patient curator earns a carry worth roughly 2 to 10% of its bond per week in quiet weeks, and is wiped out (about -93%) in a −14% week. The tight chaser loses bond in four of five weeks. The bond is a real price of the guarantee; carry only repays it for a curator that stays near par. Depositors were never below par in any of these weeks.

## Method

- **Data.** The same replay as the README results: every real Uniswap v3 ETH/USDC 0.05% swap of a week, replayed through the hook and two vaults (`test/Replay.t.sol`), hourly settlement, carry 20%, minimum bond 2%.
  - Two weeks are the committed `demo/out/*.csv` (Oct 31 and Nov 7).
  - Three more weeks (Oct 10, 17, 24) were replayed with the same test and are kept in `research/curator-economics/replay-*.csv`. Rerun: `REPLAY_CSV=data/weeks/2026-10-10.csv REPLAY_OUT=demo/out/x.csv forge test --match-contract ReplayTest`.
  - Ten vault-weeks in all (5 weeks, Patient ±10% and Chaser ±2%).
- **Units.** Every figure is a fraction of the vault's starting capital (NAV = 1). The curator posts a bond of 5% (10% of the token1 half), and Chaser tops it up when refused for being under the floor. The only top-up in the five weeks is Chaser in the Nov 7 week (1.06%, from the test log).
- **Bond at risk** = bond posted at start + top-ups.
- **Carry** = cumulative carry the curator earned as free shares (the `p_carry` / `c_carry` columns, the same figure the README shows).
- **Bond change** = bond value at the end (bond tokens plus locked bond shares at NAV) minus bond at start minus top-ups. It is negative when shortfalls ate the bond and later excess did not refill it.
- **Curator net** = carry + bond change. This is the curator's own result before its opportunity cost.
- **Net / bond, week** = net divided by bond at risk. **Carry / bond, annualised** = carry / bond × 365 / days (simple, not compounded; days = 6.96).
- Not shown: annualised net, because a loss above 100% of the bond is not a rate (the bond cannot lose more than itself).
- Reproduce: `python3 research/curator-economics/compute.py`.

## Table

| Week (ETH move) | Vault | Bond posted | Carry | Bond change | Curator net | Net / bond, week | Carry / bond, annualised | Fired |
|---|---|---|---|---|---|---|---|---|
| 2026-10-10 (-2.7%) | Patient | 5.00% | 0.22% | -0.09% | +0.13% | +3% | +225% | no |
| 2026-10-10 (-2.7%) | Chaser | 5.00% | 0.10% | -1.50% | -1.40% | -28% | +101% | no |
| 2026-10-17 (-1.5%) | Patient | 5.00% | 0.20% | -0.08% | +0.12% | +2% | +211% | no |
| 2026-10-17 (-1.5%) | Chaser | 5.00% | 0.80% | -0.48% | +0.31% | +6% | +834% | no |
| 2026-10-24 (-5.9%) | Patient | 5.00% | 0.47% | +0.00% | +0.48% | +10% | +495% | no |
| 2026-10-24 (-5.9%) | Chaser | 5.00% | 0.66% | -4.97% | -4.31% | -86% | +688% | yes |
| 2026-10-31 (-0.3%) | Patient | 5.00% | 0.41% | +0.05% | +0.46% | +9% | +426% | no |
| 2026-10-31 (-0.3%) | Chaser | 5.00% | 0.69% | -2.50% | -1.81% | -36% | +723% | no |
| 2026-11-07 (-13.8%) | Patient | 5.00% | 0.06% | -4.72% | -4.67% | -93% | +59% | yes |
| 2026-11-07 (-13.8%) | Chaser | 6.06% | 0.22% | -2.87% | -2.65% | -44% | +192% | no |

Averages over the five weeks: Patient net / bond **-14% per week** (median +9%; +2 to +10% in the four calm weeks, -93% in the crash week); Chaser **-38% per week**.

## Reading it honestly

- **Carry alone looks great** (59 to 834% annualised on the bond), which is the number to quote only next to the net column. A week of carry is small money (0.06 to 0.8% of capital) next to the bond it ties up (5%).
- **Patient is the curator who opts in.** It earns +0.1 to +0.5% of capital net in four weeks and loses 4.7% in the Nov 7 week (ETH -13.8%, fired on day 6.2). One crash week costs about as much as ten calm weeks earn (+3, +2, +10, +9 per cent per week sums to +24; -93 in one). At about +6% in a calm week and -93% in a crash week, break-even needs crash weeks to be rarer than about 1 in 17, or a smaller bond.
- **Chaser pays for the guarantee.** Re-centering ±2% pays rebalancing losses to depositors every week the price moves; it beat par in the README's range week but spent half its bond doing it. It is the strategy the guarantee is built to punish.
- **Bond refills matter.** The bond change already includes excess that refilled the bond before any carry (Patient, range week, ended with a bond 0.05% above its start).
- **Limits.** Five weeks, one pool, one fee tier, two fixed strategies, no tuning of the bond or carry. The result is a measurement, not a forecast. A curator with a lower-variance strategy or a smaller bond (the floor is 2%, here 5% was posted) has different economics; `carryBps` and the bond size are the knobs. The 20% carry was not fitted to these weeks.
