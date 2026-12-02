#!/usr/bin/env python3
"""Break-even floor premium: the premium (bps per year of depositor NAV) at which a curator's bond does not shrink.
Offline, stdlib only. Reuses the 2,151 real Uniswap v3 ETH/USDC 0.05% positions of research/trial-vs-bond (each
position = one curator strategy, all entering at open, 7-day horizon, hourly epochs) and the same hourly settlement
rules as research/trial-vs-bond/analysis.py run_depositor, plus the v9 premium: after each epoch's shortfall check the
depositors pay `p x dt/year` of their value into the bond (nothing once fired).
  python3 -I research/floor-premium/price.py          -> research/floor-premium/results.json + table
"""
import json, os, statistics, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "trial-vs-bond"))
import analysis as A  # noqa: E402

YEAR = 365 * 86400
CARRY = A.CARRY


def run(p, i0, j, B, prem):
    """Bond change (fraction of capital) over [i0, j] with premium rate prem (per year, e.g. 0.05)."""
    rows = p["rows"]
    N, Bd, Def, fired = 1.0, B, 0.0, False
    for e in range(i0, j):
        q = rows[e + 1][4] / rows[e][4]
        pr = A.par_ratio(rows[e], rows[e + 1])
        dt = rows[e + 1][0] - rows[e][0]
        if fired:
            N *= pr
            continue
        s = N * (pr - q)
        if s > 0:
            pay = min(s, Bd)
            Bd -= pay
            Def += pay
            N = N * q + pay
            if Bd <= 1e-15:
                fired = True
                continue  # fired this epoch: no premium
        else:
            x = -s
            refill = min(x, Def)
            Bd += refill
            Def -= refill
            N = N * pr + (x - refill) * (1 - CARRY)
        prm = N * prem * dt / YEAR
        N -= prm
        Bd += prm
    return Bd - B, fired


def population():
    P = A.load()
    out = []
    for p in P:
        if p["dur"] < A.H:
            continue
        t_end = min(p["dur"], 7 * A.D)
        j = A.idx_at_or_before(p, t_end) if t_end < p["dur"] else len(p["rows"]) - 1
        if j > 0:
            out.append((p, j))
    return out


def changes(pop, B, prem):
    return sorted(run(p, 0, j, B, prem)[0] / B for p, j in pop)


def stat(pop, B, prem):
    ch = changes(pop, B, prem)
    return statistics.mean(ch), statistics.median(ch), q(ch, .75)


def q(ch, f):
    return ch[min(len(ch) - 1, int(f * len(ch)))]


def breakeven(pop, B, which):
    """Smallest premium (bps/yr) with mean (which=0), median (1) or the 75th-percentile curator (2) bond change >= 0. None if > 100_000 bps."""
    lo, hi = 0.0, 1000.0  # 100_000 bps
    if stat(pop, B, hi)[which] < 0:
        return None
    if stat(pop, B, 0.0)[which] >= 0:
        return 0.0
    for _ in range(40):
        mid = (lo + hi) / 2
        if stat(pop, B, mid)[which] >= 0:
            hi = mid
        else:
            lo = mid
    return hi * 10_000


def main():
    pop = population()
    res = dict(n=len(pop), horizon_days=7, bonds={})
    for B in (0.02, 0.05, 0.10):
        m0, med0, _ = stat(pop, B, 0.0)
        r = dict(mean_bond_change_no_premium=m0, median_bond_change_no_premium=med0,
                 breakeven_mean_bps=breakeven(pop, B, 0), breakeven_median_bps=breakeven(pop, B, 1), breakeven_p75_bps=breakeven(pop, B, 2))
        for bps in (0, 100, 300, 500):
            ch = changes(pop, B, bps / 10_000)
            r[f"at_{bps}bps"] = dict(mean=statistics.mean(ch), median=statistics.median(ch), p75=q(ch, .75), p90=q(ch, .90),
                                     share_bond_not_shrinking=sum(c >= -1e-12 for c in ch) / len(ch),
                                     weekly_premium_pct_of_bond=bps / 10_000 * 7 / 365 / B * 100)
        res["bonds"][f"{int(B * 100)}%"] = r
    json.dump(res, open(os.path.join(HERE, "results.json"), "w"), indent=1)
    print(json.dumps(res, indent=1))


if __name__ == "__main__":
    main()
