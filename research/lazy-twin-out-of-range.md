# Lazy twin out of range: can it be exact, and what does the bound cost?

Judge note: `HurdleVault.lazyTwin` credits the twin with the pool-wide fee growth, as if the twin range were always in range. Once price leaves the range that overstates the hurdle. Conservative (less carry), but imprecise.

**Outcome: not changed.** No correct improvement fits, and the measured cost of the imprecision on both real weeks is 0.000 bp of carry. No contract change, so nothing to redeploy.

## Why it cannot be made exact

The twin is "the narrowest range held since the last baseline, put in at the epoch start and never touched". Its fees would be `feeGrowthInside(twin range)` over the epoch.

- Pool state only has `feeGrowthInside` for ticks that are initialised. The twin's ticks were generally not initialised at the epoch start (a curator who narrows mid-epoch holds the narrower range only from then on), and after a rebalance the old range's ticks are cleared once the vault is its only LP. So the start-of-epoch snapshot the exact value needs does not exist for exactly the epochs where the twin differs from the vault's live range.
- The only exact case is "no rebalance this epoch, twin = live range". There the vault IS its twin, `nav` is the exact twin, and carry is already zero (see `test_inRangeEpochTwinIsExact`, `test_staticNarrowRangeEarnsNoCarry`). Exact fees there change no payout.
- Estimators from what the hook has (block-open tick, tick accumulator, price at the two settlement snapshots) are not upper bounds. "Credit fees only while spot is in range at the boundary snapshots" gives 0 to a static range that was in range only between the snapshots, so a static vault would beat its twin and collect leverage carry, which is the thing v8 exists to stop. The hook's accumulator keeps about 31 minutes of history, not an epoch, and the time in range is not the fee share in range anyway.
- Size. A prototype of the exact no-rebalance case (snapshot `getFeeGrowthInside` in `_resetStart`, a `moved` flag, use the inside growth in `_benchAt`) took HurdleVault from 24,442 to 25,395 bytes of runtime: 819 bytes over EIP-170, against 134 bytes of headroom. It still would not cover rebalanced epochs, and it changes no payout. Making room means moving `previewDeposit`/`previewWithdraw` out, which changes the ABI the app reads.

## What the upper bound costs, measured

`test/TwinCost.t.sol` replays each real week (same harness as `Replay.t.sol`) and logs, per vault and settlement, the twin range, epoch start/end, NAV, par, the twin as built, and the take. `data/twin_cost.py` then re-prices every twin EXACTLY from the swap path (fees credited only while price is inside the twin range, v4's swap-to-price rule) and recomputes carry with the contract's own `_reward` rules (recoup first, then `carryBps` of what is above the gap). The recomputation with the twin as built matches the contract's `take` in every epoch of both weeks (asserted in the script).

Output (`research/twin-cost/*.txt`, inputs `research/twin-cost/*.csv`):

| Week | Vault | epochs where the exact twin is lower | largest drop (bp of NAV) | epochs where carry changes | extra carry with the exact twin |
|---|---|---|---|---|---|
| Range (Oct 31) | Patient (static +-10%) | 2 of 166 | 8.80 | 0 | 0.000 bp |
| | Chaser (re-centres +-2%) | 23 of 166 | 59.88 | 0 | 0.000 bp |
| ETH -14% (Nov 7) | Patient | 24 of 166 | 8.73 | 0 | 0.000 bp |
| | Chaser | 15 of 166 | 38.05 | 0 | 0.000 bp |

The twin is overstated in 2 to 24 epochs per vault and week, by up to 60 bp of NAV in one epoch, but never by enough to flip a payout: where price left the twin range the vault itself also earned less than its twin, so the excess over the (overstated) hurdle was already non-positive. Chaser carry is 0.237% of capital on the range week and 0 on the down week, identical under both hurdles.
(Carry here is the contract's `_reward` accounting, so it differs a little from the `take - recoup` estimate in `research/concentration-neutral-carry.md`.)

Caveat: the exact twin from the CSV omits the fee growth the vaults' own rebalance swaps add to the pool; one epoch per vault-week differs by 0.3 to 18 bp of NAV from the contract's twin for that reason. It does not affect the conclusion.

## What is pinned instead

`test/TwinOutOfRange.t.sol`:
- after an excursion, the twin as built exceeds the static vault's own result (which is its exact twin) by at least the credit for fees earned while the range was untouched, and by at most the credit for all fee growth; the vault earns no carry;
- for an epoch spent in range the twin as built equals the vault's NAV to 1e-12 relative, so the bound is tight when it should be.

Reproduce: `TWIN_CSV=data/weeks/2026-10-31.csv TWIN_OUT=demo/out/x.csv forge test --match-contract TwinCost`, then `python3 -I data/twin_cost.py data/weeks/2026-10-31.csv demo/out/x.csv` (delete the file from demo/out afterwards).
