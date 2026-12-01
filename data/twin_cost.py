"""What does crediting the lazy twin with pool-wide fee growth cost the curators? (research/lazy-twin-out-of-range.md)

HurdleVault.lazyTwin credits the twin (a static copy of the narrowest range the vault held this epoch) with the
whole pool's fee growth, as if it were always in range. A real static copy earns only while price is inside its
range. This script re-prices the twin with in-range fees only, EXACTLY, from the real swap path, and recomputes the
carry each vault would have been paid under that tighter hurdle. It changes nothing on-chain; it measures the
size of the imprecision.

Inputs: the swap CSV and the per-settlement log written by test/TwinCost.t.sol (twin range, start/end price, nav,
par, the twin as built, the carry actually taken).
Usage: python3 -I data/twin_cost.py data/weeks/2026-10-31.csv research/twin-cost/range-week.csv
"""
import csv, sys
from decimal import Decimal as D, getcontext

getcontext().prec = 50
Q96 = D(2) ** 96
F = D(500) / D(1_000_000)
FEE_K = F / (1 - F)
CARRY = D(2000) / D(10_000)


def sq(tick):
    return (D("1.0001") ** D(tick)).sqrt()


def ref_amounts(s, a, b):
    """Token amounts of one unit of liquidity of [a, b] at sqrt price s (all real, not x96)."""
    if s <= a:
        return (1 / a - 1 / b, D(0))
    if s >= b:
        return (D(0), b - a)
    return (1 / s - 1 / b, s - a)


def value(s, a, b, f0=D(0), f1=D(0)):
    a0, a1 = ref_amounts(s, a, b)
    return (a0 + f0) * s * s + a1 + f1


def twin(nav0, s0, s1, a, b, f0, f1):
    return nav0 * (value(s1, a, b, f0, f1)) / value(s0, a, b)


def in_range_fees(rows, prev, a, b):
    """Fee growth per unit liquidity (token0, token1) a position on [a, b] earns while the price walks `rows`
    from `prev`, by v4's swap-to-price rule. Also the pool-wide total (the 'always in range' credit)."""
    g0 = g1 = r0 = r1 = D(0)
    p = prev
    for q in rows:
        if q > p:
            g1 += (q - p) * FEE_K
            lo, hi = max(p, a), min(q, b)
            if hi > lo:
                r1 += (hi - lo) * FEE_K
        elif q < p:
            g0 += (1 / q - 1 / p) * FEE_K
            lo, hi = max(q, a), min(p, b)
            if hi > lo:
                r0 += (1 / lo - 1 / hi) * FEE_K
        p = q
    return (g0, g1), (r0, r1)


def main():
    swaps = [(int(r["timestamp"]), D(int(r["sqrtPriceX96"])) / Q96) for r in csv.DictReader(open(sys.argv[1]))]
    log = list(csv.DictReader(open(sys.argv[2])))
    cap0 = {}
    tot = {}
    ndiff = {}
    for r in log:
        v = r["vault"]
        ts, t = int(r["tStart"]), int(r["t"])
        nav0, nav, bench = D(int(r["nav0"])), D(int(r["nav"])), D(int(r["bench"]))
        as_built, take = D(int(r["twinAsBuilt"])), D(int(r["take"]))
        cap0.setdefault(v, nav0)
        a, b = sq(int(r["twinLo"])), sq(int(r["twinHi"]))
        s0, s1 = D(int(r["s0"])) / Q96, D(int(r["s1"])) / Q96
        # the epoch's swaps: rows with tStart <= timestamp < t, starting from the price before them
        i0 = next(i for i, (x, _) in enumerate(swaps) if x >= ts)
        i1 = next(i for i, (x, _) in enumerate(swaps) if x >= t)
        walk = [p for _, p in swaps[i0:i1]]
        (g0, g1), (r0, r1) = in_range_fees(walk, swaps[i0 - 1][1], a, b)
        ub = twin(nav0, s0, s1, a, b, g0, g1) if int(r["twinHi"]) != int(r["twinLo"]) else D(0)
        exact = twin(nav0, s0, s1, a, b, r0, r1) if int(r["twinHi"]) != int(r["twinLo"]) else D(0)
        # Carry under each hurdle, as HurdleVault._reward: the bond refill (recoup, grossed up by supply/depositor shares)
        # comes off the top and does not depend on the twin; carry is carryBps of what is left above the gap.
        excess = max(D(0), nav - bench) if r["fired"] == "0" else D(0)
        gap_ub = max(D(0), as_built - bench)
        gap_ex = max(D(0), exact - bench)
        d, sup, exl = D(int(r["deficitBefore"])), D(int(r["supply"])), D(int(r["excluded"]))
        recoup = min(excess, d * sup / (sup - exl)) if d > 0 and sup > exl else D(0)
        c_ub = CARRY * max(D(0), excess - recoup - gap_ub)
        c_ex = CARRY * max(D(0), excess - recoup - gap_ex)
        assert abs(recoup + c_ub - take) <= nav0 * D("2e-6") or take == 0 and recoup + c_ub < nav0 * D("2e-6"), \
            f"{v} {t}: reconstruction {recoup + c_ub} != contract take {take}"
        # sanity: our twin with the pool-wide growth matches the contract's to rounding, and its carry matches `take`
        # (the contract's fee growth also includes the vaults' own rebalance swaps, which the CSV does not have)
        t = tot.setdefault(v, [D(0), D(0), D(0), D(0), 0, 0, D(0), D(0), 0])
        t[0] += take
        t[1] += c_ub
        t[2] += c_ex
        t[3] += max(D(0), nav - bench)
        lower = (as_built - exact) / nav0 * 10_000  # bp of epoch-start NAV the as-built hurdle sits above the in-range-only twin
        t[4] += lower > D("0.01")
        t[5] += 1
        t[6] = max(t[6], lower)
        t[7] += lower
        t[8] += (c_ex > c_ub + nav0 * D("1e-9"))
        if abs(ub - as_built) > nav0 * D("1e-5"):
            ndiff.setdefault(v, []).append((t_ := int(r["t"]), float((ub - as_built) / nav0 * 10_000)))
    for v, name in (("p", "Patient"), ("c", "Chaser")):
        take, c_ub, c_ex, exc, below, n, worst, tot_lower, flips = tot[v]
        cap = cap0[v]
        print(f"{name:8s} {n} epochs, start capital {float(cap) / 1e18:.1f} ETH-equivalent")
        print(f"   excess over par, summed: {float(exc / cap * 100):.3f}% of capital;  contract take incl. bond refills: {float(take / cap * 100):.3f}%")
        print(f"   carry as built (recomputed, matches the contract per epoch): {float(c_ub / cap * 100):.4f}% of capital")
        print(f"   carry with the in-range-only twin:                           {float(c_ex / cap * 100):.4f}% of capital"
              f"   (+{float((c_ex - c_ub) / cap * 10_000):.3f} bp)")
        print(f"   epochs where the in-range-only twin is lower than the one built: {int(below)} of {n}"
              f" (largest {float(worst):.2f} bp of NAV, mean over all epochs {float(tot_lower / n):.3f} bp);"
              f" epochs where that changes the carry: {flips}")
        if v in ndiff:
            print(f"   reconstruction check: {len(ndiff[v])} epochs where the twin from the CSV's fee path differs from the "
                  f"contract's by > 0.1 bp of NAV (max {max(abs(x[1]) for x in ndiff[v]):.3f} bp)")


if __name__ == "__main__":
    main()
