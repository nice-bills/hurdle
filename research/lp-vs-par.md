# How many Uniswap v3 LPs lose to par?

**Headline.** Over the 30 UTC days 2026-10-30 to 2026-11-28, **64.7%** of concentrated LP positions on Uniswap v3 ETH/USDC 0.05% (`0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640`) that were opened and closed inside the window ended **worse than par** (705 of 1,089; 95% Wilson interval 61.9% to 67.5%). Weighted by capital the share is **54.0%**.

Par is a passive full-range LP holding the same capital over the same interval, fees included. It is the benchmark Hurdle enforces onchain.

| | non-JIT (headline) | JIT-like (separate) |
|---|---|---|
| positions | 1,089 | 229 |
| capital deployed (sum of deposits) | $36.2M | $62.4M |
| worse than par, by count | **64.7%** | 13.5% |
| worse than par, by capital | **54.0%** | 13.1% |
| median gap vs par | **-9.6 bp** | +0.04 bp |
| mean gap vs par (by count / by capital) | -57.8 bp / -13.3 bp | n/a |
| worse than HODL (secondary), by count / by capital | 40.1% / 33.3% | n/a |

Gap = (outcome - par) / deposit value at open, in basis points. Percentiles of the gap across the 1,089 headline positions:

| p1 | p5 | p10 | p25 | **p50** | p75 | p90 | p95 | p99 |
|---|---|---|---|---|---|---|---|---|
| -718 | -398 | -253 | -76 | **-9.6** | +6.1 | +44 | +112 | +318 |

Histogram (bp, counts): `<-1000`: 2, `-1000..-500`: 28, `-500..-200`: 117, `-200..-100`: 96, `-100..-50`: 77, `-50..-20`: 114, `-20..0`: 271, `0..20`: 207, `20..50`: 73, `50..100`: 40, `100..200`: 38, `200..500`: 23, `500..1000`: 3. The distribution is tight around zero with a long left tail: most losses are small, the big ones are large.

The finding survives every cut I tried (share worse than par, by count / by capital):

| cut | n | by count | by capital |
|---|---|---|---|
| deposit >= $1,000 | 811 | 63.7% | 53.9% |
| deposit >= $10,000 | 469 | 61.0% | 53.5% |
| two-sided deposit at open | 596 | 65.1% | 53.2% |
| one-sided deposit (range order) | 493 | 64.3% | 54.5% |
| earned any fee (was in range at some point) | 891 | 62.4% | 54.3% |
| earned fees and open >= 1 h | 727 | 60.4% | 51.7% |
| duration < 1 h | 268 | 78.0% | 73.5% |
| 1 h to 1 d | 469 | 54.4% | 57.4% |
| 1 d to 7 d | 268 | 66.4% | 43.8% |
| >= 7 d | 84 | 75.0% | 35.4% |

Including JIT positions the numbers would be 1,318 positions, 55.8% by count, 28.1% by capital. That is why JIT is reported separately: a JIT position is open for one block, collects fees from one large swap and almost always beats par, but it is not the LP experience the claim is about.

Full per-position data: [`lp-vs-par/results.csv`](lp-vs-par/results.csv) (1,318 rows). Machine-readable summary: [`lp-vs-par/summary.json`](lp-vs-par/summary.json).

## Rerun

```
python3 research/lp-vs-par/lp_vs_par.py --end-date 2026-11-29 --days 30 --head 26519182   # about 5 minutes cold, a minute with .cache
python3 research/lp-vs-par/verify.py 1402650 1411670 1402907                             # the three worked examples
```

With no arguments the window becomes the 30 complete UTC days before today. Needs Python 3 and `requests`. No keys, no accounts. Blocks 26,301,845 to 26,517,182. `--head` pins the end of the "tail" of events used to find collects after the window (otherwise it is the current head, which can add a few late collects).

## Data (free public RPC only)

- `https://rpc.mevblocker.io` serves `eth_getLogs` up to 10,000 blocks (the script splits when a chunk exceeds 10,000 results) and archive `eth_call`. `https://eth.drpc.org` is the `eth_call` fallback. No key was needed.
- Pool events: `Swap` (190,932), `Mint`, `Burn`, `Collect`, `SetFeeProtocol` (none occurred). NonfungiblePositionManager events: `IncreaseLiquidity`, `DecreaseLiquidity`, `Collect`, and `Transfer` from the zero address (to prove an NFT was minted inside the window).
- NPM events are matched one-to-one to pool events in the same transaction by liquidity and amounts. That gives each NFT its tick range and its exact log position, so ordering against swaps is exact.
- Positions held by an address directly (bots, vaults) are keyed by (owner, range), split into episodes (liquidity 0 to 0), and each episode's starting liquidity is checked with an archive call to `positions()`. This uses a small Keccak implementation in the script (self-tested).

## Method, per position

1. **Scope.** Only positions with a single add and a single full removal, both inside the window. Positions opened before or still open at the end are excluded. Full-range positions (they are par) and deposits under $1 are excluded.
2. **Outcome** = all tokens received (principal withdrawn plus fees collected, from the pool/NPM `Collect` events), valued in USDC at the **close price** (pool spot price just before the burn log).
3. **Par** = the deposit's value at the open price, put into full range at open and held to close, with its pro-rata share of fees. Hurdle's closed form: `value1 = L_f * (2*s1 + dfg0*P1 + dfg1)`, `s` = sqrt price, `P = s^2`, `dfg` = growth of `feeGrowthGlobal` from open to close, `L_f` = capital / (2 * s_open). See [benchmark-math.md](benchmark-math.md).
4. **Fee growth** is reconstructed from swap events in exact log order: each swap adds `ds * f/(1-f)` per unit of liquidity (`ds` in sqrt price for token1-in, in 1/sqrt price for token0-in), times the LP share `1 - 1/N` because this pool has `feeProtocol = 0x44`, i.e. 1/4 of fees go to the protocol (set for the entire window). Archive `feeGrowthGlobal` confirms it: over the full window the reconstruction is 0.9999998x (token0) and 1.0000000x (token1) of the archive delta.
5. **HODL** = the deposited tokens, untouched, valued at the close price.
6. **JIT flag** = close block minus open block <= 1. Reported separately.
7. **Gas, swap costs and slippage are ignored**, for both the position and par.

## Checks that it is right

- **Fee model.** For 400 random non-JIT positions that earned fees, the fees actually collected (collects minus principal) divided by the fees the reconstruction predicts from L, the tick range and the swap path: median 1.00000005, p10 0.9999997, p90 1.0000002, all 400 within 5%. The accounting of fees, protocol cut and in-range logic is therefore exact, not approximate.
- **Archive cross-check** in `verify.py`: for each worked example the archive `feeGrowthGlobal` delta between the open and close blocks matches the reconstruction to the printed 7 digits.
- **Three worked examples** below were re-derived from transaction receipts and archive state, independently of the bulk matching logic.

## Three worked examples

All figures from `verify.py`. "Archive inputs" uses the state at the end of the block before each event; "pipeline" uses exact log order inside the block. They differ by under 0.2 bp of gap.

**A. Lost to par (-659 bp): one-sided ETH range order in a falling market.** NFT 1402650, ticks 193,890 to 200,230.
- Open, block 26,402,174: deposited 9.99999999999999725 WETH, 0 USDC. ETH $2,015.66, deposit $20,156.58.
- Close, block 26,416,416: burned the same 9.99999999999999725 WETH; collected 10.0000077534 WETH plus 0.015641 USDC. Price never entered the range, so fees were only $0.03. Outcome at close price ($1,741.43): $17,414.36.
- Par: put the $20,156.58 into full range at open (about half ETH). The archive `feeGrowthGlobal` delta is token0 1.614e-8 and token1 9.313 per unit of liquidity, which earns par $7.26 of fees. Par ends at $18,742.61.
- Gap: (17,414.36 - 18,742.61) / 20,156.58 = -659 bp. HODL gap is 0.0 bp: the position behaved exactly like holding the ETH.
- Lesson: for a one-sided deposit, "worse than par" is largely a directional bet (all ETH vs half ETH). The HODL column isolates this.

**B. Lost narrowly (-18.7 bp): a tight two-sided range that earned fees.** NFT 1411670, ticks 201,560 to 201,960 (about a 4% band).
- Open, block 26,503,551: deposited 13,038.620083 USDC + 8.168032 WETH at $1,728.88, deposit $27,160.16.
- Close, block 26,507,193: burned 15.782433 WETH, 0 USDC (price left the range downward, so all USDC became ETH); collected 49.766739 USDC + 15.814087 WETH, so fees were 49.77 USDC + 0.0316535 WETH, about $103. Outcome at $1,693.51: $26,831.15.
- Par: $26,881.98, of which fees were only $1.04 (full range earns little per dollar over 10 hours; the 4% band earned $103).
- Gap: -50.83 / 27,160.16 = -18.7 bp (archive inputs: -18.8 bp). Versus HODL: -14.8 bp. It collected real fees and still did not beat par, because the price exit converted the band's USDC into falling ETH, which cost more than the fees paid.

**C. Beat par (+281 bp): wide range, USDC-heavy deposit in a falling market.** NFT 1402907, ticks 200,310 to 203,880.
- Open, block 26,403,657: deposited 31,625.895960 USDC + 1.964459 WETH at $1,929.75, deposit $35,416.80.
- Close, block 26,416,457: burned 20,989.337618 USDC + 7.765755 WETH; collected 21,059.260783 USDC + 7.805760 WETH, so fees were 69.92 USDC + 0.04000532 WETH, about $140. Outcome at $1,742.02: $34,657.01.
- Par: $33,661.61 ($11.60 of fees). Par is 50% ETH, while this deposit was 89% USDC, so par took far more of the price drop.
- Gap: (34,657.01 - 33,661.61) / 35,416.80 = +281 bp. Versus HODL: -110 bp. It lost to just holding, but fees ($140) and the low ETH share beat the 50/50 par. Direction matters as much as skill here.

## Does it only hold because the market fell?

No. Same method, same pool, three 30-day windows picked from ETH price history (archive `slot0`, sampled every 10 days over the past year): the latest window (ETH down), a window where ETH rose more than 15%, and a flat one (within +/-5%). Non-JIT positions only; ETH move is first-swap spot to last-swap spot.

| Window (UTC) | ETH move | n | Worse than par, by count (95% CI) | Worse than par, by capital | Median gap vs par | Worse than HODL (count) | JIT-like, separate |
|---|---|---|---|---|---|---|---|
| 2026-10-30 to 11-28 (down) | -27.2% ($2,261 to $1,646) | 1,089 | 64.7% (61.9 to 67.5) | 54.0% | -9.6 bp | 40.1% | 229 |
| 2026-08-01 to 08-30 (up) | +29.9% ($1,861 to $2,417) | 661 | 63.1% (59.3 to 66.7) | 75.7% | -8.7 bp | 49.3% | 152 |
| 2025-12-14 to 2026-01-12 (flat) | -0.7% ($3,115 to $3,092) | 401 | 40.9% (36.2 to 45.8) | 63.9% | +0.5 bp | 34.7% | 926 |
| **Pooled, all 3** | | **2,151** | **59.8%** | **65.7%** | **-4.6 bp** | | 1,307 |

**Pooled: across the three regimes, 59.8% of concentrated positions (1,286 of 2,151) ended worse than par, 65.7% by capital.**

Reading it honestly:
- By capital, a majority of dollars lost to par in all three regimes (54%, 76%, 64%), including the flat one. A rising market made it worse by capital, not better.
- By count, the flat window is the odd one: only 40.9% lost and the median gap is about zero. So "most positions lose" is true in trending months (63 to 65%) but not in a flat month. Quote the capital-weighted share or the trending-month count share, not "two thirds always".
- The flat window had 926 JIT-like episodes (vs 401 real positions), so its non-JIT count is small and the JIT share of activity is unusually high. The JIT cohort is excluded here as everywhere.
- The Uniswap protocol fee switch (1/4 of fees) was off at the start of the flat window and switched on inside it (one `SetFeeProtocol` event). The reconstruction replays it, and still matches archive `feeGrowthGlobal` to 5 digits in all three windows; the 400-position fee-model check passes in all three (median 1.0000, share within 5%: 100% / 100% / 99.5%).
- Older windows look for late collects only 7 days past the window end (`--tail-blocks 50400`); the few positions collected later are dropped as uncollected.

Rerun the other two windows:

```
python3 research/lp-vs-par/lp_vs_par.py --end-date 2026-08-31 --days 30 --tail-blocks 50400 --tag=-rise
python3 research/lp-vs-par/lp_vs_par.py --end-date 2026-01-13 --days 30 --tail-blocks 50400 --tag=-flat
```

Outputs: `lp-vs-par/results-rise.csv`, `summary-rise.json`, `results-flat.csv`, `summary-flat.json`.

## Assumptions

- **Gas and swap costs ignored.** An LP who wanted par would also have paid to swap into a 50/50 split at open; a one-sided LP would not. This slightly flatters par for one-sided deposits.
- **Price = pool spot** just before the mint or burn log, not a TWAP. Hurdle onchain uses a TWAP for manipulation resistance; offchain, in-block ordering is exact so spot is right.
- **Capital** is valued in USDC at the open price. "Same deposited tokens in full range" is read as the same *value* in a 50/50 full-range position, which is how Hurdle defines par. The literal reading is impossible for one-sided deposits.
- **Outcome includes all collects** between open and the end of the data, even after the burn. Fees accrue only while liquidity exists, so only the timing of collection, not the amount, can be late.
- **JIT** = close block - open block <= 1 block. The 229 JIT-like episodes are excluded from the headline and reported separately.
- **Fee tier** 0.05%, protocol fee 1/4 on both tokens for the whole window (read from archive `slot0`).

## Caveats (read these before quoting)

1. **Survivorship by construction.** The headline is "opened and closed inside the window". That is what was asked, but it excludes long-lived positions and positions still open. Positions with several adds or partial removals are also excluded (125 NFTs with several adds, 5 with partial removals, 22 direct episodes), as are 428 NFTs opened before the window and 351 still open. If long-lived positions behave differently, this is not "all LPs".
2. **Market regime.** ETH fell about 27% over the headline window, and par (half ETH) beats an all-ETH range order in a falling market. The regime table above reruns a rising (+30%) and a flat (-0.7%) month: by capital the result holds in all three (54%, 76%, 64% worse), by count it holds in trending months (63 to 65%) but not in the flat one (41%). Compare against HODL for a direction-neutral view.
3. **Short positions dominate counts.** Median duration is 7.6 hours. 78% of positions under an hour lose to par by count; by capital, long positions (7 days or more) mostly win (35% worse), while by count they mostly lose (75% worse). Both views are in the table above.
4. **Wallet-level netting is invisible.** One economic LP may hold several NFTs, and some "positions" are vault or bot internals. Counts are positions, not people.
5. **Ties.** Positions with exactly the HODL outcome (one-sided, never in range, no fees) are counted as "not worse than HODL". The HODL median of exactly 0.0 bp is because of those, not a bug.
6. **No uncollected-fee guess.** Positions whose collected tokens are less than the withdrawn principal (3) are excluded as "not collected". Positions that leave some fees uncollected look worse than they are; the 400-position check shows this is rare, but it is not impossible in the rest.
7. **Window boundaries.** A position opened at 23:59 on 2026-11-28 and closed after midnight is excluded; the same for positions opened before 2026-10-30.

## Files

- [`lp-vs-par/lp_vs_par.py`](lp-vs-par/lp_vs_par.py): fetch, match, value, summarize.
- [`lp-vs-par/verify.py`](lp-vs-par/verify.py): receipts and archive re-derivation for chosen NFTs.
- [`lp-vs-par/results.csv`](lp-vs-par/results.csv), [`lp-vs-par/summary.json`](lp-vs-par/summary.json).
- Raw log cache: `research/lp-vs-par/.cache/` (git-ignored; refetched on demand).
