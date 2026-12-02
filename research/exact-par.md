# Exact par and the wash bound (v9)

v8 capped par's fee credit at 80% APR of NAV. That made par a tuned heuristic: a real fee burst above the cap counted as curator excess (6 of 831 hourly settlements, all in the 2026-10-24 week). v9 removes the cap. Par is the closed form `nav0 * (s1/s0) + L * (dfg0 * P1 + dfg1)` for any fee growth, and `ParHistoryV9` uses the same formula. This note says what that costs, what replaces the cap, and what the replacement does not cover.

## 1. What the cap defended against

Par credits the vault with the fee growth a full-range position of the vault's size would have earned. Fee growth is global, so a wash trade (a round trip that returns the price) raises it. An idle or out-of-range vault earns none of it, shows a "shortfall" against par, and the bond pays depositors. If the attacker is a depositor, it collects part of that payment.

Same-block washes are already harmless (the vault reads fee growth as of the block's first swap, and the TWAP weights only the pre-swap tick). The case is a wash in block `n`, settled in a later block. A flash loan makes the wash capital-free, so volume is not a cost.

## 2. The exact inequality

Let, for one wash of fee volume `F` (token1 value) spread over in-range liquidity `L = L3 + La` (`L3` third-party, `La` the attacker's own LPs):

- Fee growth per unit liquidity rises by `F / L`.
- The vault's par fee credit rises by `Lv * F / L`, where `Lv = NAV / (2 s)` is its full-range-equivalent liquidity (an idle vault adds nothing to `L`).
- The attacker owns a share `alpha` of the depositor shares, so it receives at most `alpha * Lv * F / L` of the bond's payout (less, since curator and bond shares absorb their part).
- It pays `F` in swap fees and gets back its own LP share `La / L`, so its net fee cost is `F * L3 / L`.

```
attacker net  =  F * (alpha * Lv  -  L3) / (L3 + La)
```

The attacker's own liquidity `La` only scales the result: it recycles its fees but does not change its sign. Only third-party liquidity `L3` is a cost.

`test/WashBound.t.sol` measures exactly this, as the change in the attacker's whole portfolio (wallet, LP position with collected fees, vault shares), and fuzzes `L3`, `La`, `alpha`, the number of blocks and the volume. The concrete case (`L3 = 2 Lv`, `alpha = 1`) loses exactly the bond payout: net `= -F/2`.

## 3. The bound

A deposit (and the first deposit) is accepted only while

```
Lv  <=  MAX_DEPTH_BPS / 10_000  *  L3        (MAX_DEPTH_BPS = 5_000, i.e. Lv <= L3 / 2)
```

where `L3` is the pool's in-range liquidity at the spot tick less the vault's own liquidity if it is in range (a vault in range earns the wash fees itself, which is why it is never drained). Otherwise `PoolTooThin()` reverts. Withdrawals are never blocked.

**One-line proof.** `alpha <= 1` and `Lv <= L3/2` give `alpha * Lv - L3 <= -L3/2 < 0`, so every wash of volume `F` loses at least `F * L3 / (2 (L3 + La))` for any attacker, any deposit share, any volume, any attacker liquidity.

The 50% margin (instead of 100%) makes the loss strict and covers the part of the bond payout that rounds up.

## 4. What this does not cover (read this)

The proof needs `L3` to be third-party liquidity at every price the wash trades through. The on-chain check can only see total in-range liquidity at the spot tick at deposit time. Three gaps follow, and the only bound on them is the bond itself:

1. **Self-supplied depth.** If the attacker supplies the liquidity the check counts, `L3` is really 0 and the attacker recycles every fee. `test_limit_attackerSuppliedDepthIsNotDeterred` pins it: the attacker profits, by at most what the bond paid out. The check raises the capital such an attacker needs to about `2 * NAV` of liquidity held in the pool, but does not make it unprofitable.
2. **Depth only at spot.** Fee growth per unit liquidity from moving the price across a range `d(sqrt P)` is `fee * d(sqrt P)` whatever the liquidity there is. A wash that moves the price to a region where third-party liquidity is thin or absent, and oscillates there against the attacker's own tiny position, pays almost nothing per unit of credit it creates. Crossing the deep region costs once; every further round trip in the pocket is free. The spot-depth check does not see it. Pools whose third-party liquidity includes full-range positions have no such pocket (full range is deep at every price), so the practical protection is full-range depth, which the check does not verify.
3. **Depth at deposit time, not wash time.** Third-party liquidity can leave after the deposit. Deposits are then refused until it returns (`test_laterDepositRejectedWhenDepthThins`); an attack that follows the exit is not stopped.

So v9 does not claim "provably unprofitable under any attacker". It claims: for an attacker who is not itself the pool's liquidity, a wash loses money, with the exact inequality above, and that is enforced on chain. The remaining attacker is bounded by the bond, which is also what the floor premium pays for. v8's APR cap bounded the damage of every case at about 0.91 bp of NAV per hour at the price of making par inexact; v9 trades that bound for exactness. A deployment that wants both can add a settlement-side clip later (par stays exact for reporting and `ParHistory`, and only the bond payout of the fee component is rate-limited); we did not, because it brings the 6-of-831 problem back for depositors.

## 4a. Attacker-supplied depth: measured cost

`WashBoundTest.test_measure_attackerSuppliedDepthWashCost` (and `..._longWashDrainsTheBondAndNoMore`, `..._belowTwoXDepthIsRejected`) put a number on gap 1. The attacker is the pool's only LP (`L3 = 0`, `La` = 2x, 5x or 20x the vault's `Lv`; 1x is refused by the check), owns every depositor share, and washes 20%-of-pool round trips for about 1x, 10x and 100x NAV of volume in one epoch (pool fee 0.3%, bond 20% of NAV). It then settles. All values are token1 at a fixed 1:1 valuation price.

| `La / Lv` | wash volume | bond paid, % of volume | attacker net, % of bond | swap+LP loss, % of paid |
|---|---|---|---|---|
| 2x | 1.1x NAV | 0.15% | +0.8% | 0.00% |
| 2x | 9.2x NAV | 0.15% | +6.9% | 0.00% |
| 2x | 91.7x NAV | 0.15% | +68.8% | 0.00% |
| 5x | 0.9x NAV | 0.05% | +0.3% | 0.00% |
| 5x | 9.2x NAV | 0.06% | +2.8% | 0.00% |
| 5x | 91.7x NAV | 0.06% | +27.5% | 0.00% |
| 20x | 1.0x NAV | 0.01% | +0.1% | 0.00% |
| 20x | 11.0x NAV | 0.01% | +0.8% | 0.00% |
| 20x | 91.7x NAV | 0.01% | +6.9% | 0.00% |
| 2x | 183x NAV | bond empty, vault fired | +100% | 0.00% |

(Volume is the measured input of both legs; the nominal 1x/10x/100x targets come out as shown because the second leg buys back at a lower price.)

Plain-English result: **the wash costs the attacker nothing and takes what the bond pays out.** Round trips return the price, and with `L3 = 0` the attacker is its own counterparty: the swap fees it pays come back as LP fees, so price impact and fees net to zero (swap+LP loss is under 0.005% of the payout in every cell). The bond pays depositors about `fee * (Lv / La) * volume`, so the most the check allows (`La = 2 Lv`) is **0.15% of wash volume** at a 0.3% fee tier, and deeper self-supplied pools shrink it in proportion. The bound that holds is the bond, not the cost: about 133x NAV of volume at the minimum depth empties a 20%-of-NAV bond (the 183x case drains it and fires the vault), and the attacker's profit is then the whole bond share its shares claim. What the table does not price: the attacker's capital in the pool (at least 2x NAV of value, `La = 2 Lv`), its price risk as the only LP, gas for hundreds of blocks of swaps, and other fee tiers (a 0.05% pool pays one sixth as much per unit of volume). The check makes this attack capital-heavy and slow; it does not make it unprofitable. It needs an idle or out-of-range vault: the same dominant-LP wash against a vault in range pays the bond nothing (`test_inRangeVaultIsNotDrained`), because the vault's concentrated liquidity earns the wash fees too.

## 5. What is unchanged

Block-open fee-growth snapshots (same-block washes cannot move par), the 30-minute TWAP on the pre-swap tick, the donation block, the sandwich bounds on rebalances, the lazy-twin carry hurdle, the firing rule. `washBound()` is a view returning `(Lv, L3)` for the app.

## 6. Tests

- `test/ExactPar.t.sol`: par equals the offchain reference with no cap (`data/par_reference_exact.py`, reads only the swap CSV) to within 0.001 bp at every settlement of the three real weeks, including 2026-10-24 past the first settlement the v8 cap clipped (k = 140). `REPLAY=1 forge test --match-contract ExactPar` runs every settlement. A closed-form fuzz, and a 185% APR burst credited in full.
- `test/WashBound.t.sol`: the fuzz of section 2, the concrete case, the check (reject, boundary, depth thinning, own liquidity excluded), the limit of section 4.1 and its measured cost (section 4a).
- `test/FeeCapAttack.t.sol` (v8) is unchanged and still tests the v8 vault. Its scenarios (dominant LP washing every block for an epoch, in-range versus idle vault) map to v9 as: the idle vault with `L3 = 0` is the section 4.1 limit; the in-range vault is never drained, in `WashBound.test_inRangeVaultIsNotDrained` and `test_ownInRangeLiquidityIsNotCountedAsDepth` (FeeCapAttack itself is not ported: its cap assertions have no v9 meaning).
