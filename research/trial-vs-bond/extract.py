#!/usr/bin/env python3
"""Stage 1: rebuild per-position time series from the cached Uniswap v3 logs of research/lp-vs-par.

Offline: reads research/lp-vs-par/.cache (raw logs from the original study, git-ignored) and
research/lp-vs-par/results*.csv. No network. Imports lp_vs_par.py unmodified and reuses its matcher, fee-growth
path and valuation. Writes series.csv.gz (committed, so analysis.py needs only that) and positions.csv.

Per position it stores a grid: open, +30 min, then every hour, and the close. Each grid row has
  t (seconds since open), S (sqrt price), F0, F1 (cumulative full-range fee growth per unit L since open, LP share),
  V (the position's value in USDC at that price: principal + fees accrued so far, uncollected fees included).
Run:  python3 research/trial-vs-bond/extract.py
"""
import csv, gzip, json, os, sys
HERE = os.path.dirname(os.path.abspath(__file__))
LP = os.path.join(os.path.dirname(HERE), "lp-vs-par")
sys.path.insert(0, LP)
sys.dont_write_bytecode = True
import lp_vs_par as lp  # noqa: E402

WINDOWS = [("down", "summary.json", "results.csv"), ("rise", "summary-rise.json", "results-rise.csv"),
           ("flat", "summary-flat.json", "results-flat.csv")]
GRID_FIRST = 1800
GRID_STEP = 3600


def load_cached(summ):
    w = summ["window"]
    sb, eb, head = w["start_block"], w["end_block"], w["event_tail_head"]
    def rd(name, lo, hi):
        with gzip.open(os.path.join(LP, ".cache", f"{name}_{lo}_{hi}.json.gz"), "rt") as f:
            return json.load(f)
    return dict(start_ts=w["start_ts"], end_ts=w["end_ts"], sb=sb, eb=eb, head=head,
                swaps=rd("swap", sb - 2000, eb), pool=rd("pool", sb, head), npm=rd("npm", sb, head),
                npm_mint=rd("npmtransfer", sb, head))


def principal_usdc(L, sa, sb, S):
    """USDC value (raw units) of liquidity L between sqrt prices sa<sb at sqrt price S. token0=USDC, token1=WETH."""
    P = S * S
    if S <= sa:
        a0, a1 = L * (1 / sa - 1 / sb), 0.0
    elif S >= sb:
        a0, a1 = 0.0, L * (sb - sa)
    else:
        a0, a1 = L * (1 / S - 1 / sb), L * (S - sa)
    return a0 + a1 / P


def main():
    out_series = gzip.open(os.path.join(HERE, "series.csv.gz"), "wt", newline="")
    ws = csv.writer(out_series)
    ws.writerow(["window", "id", "t", "S", "F0", "F1", "V"])
    pos_rows, check = [], []
    for tag, sfile, rfile in WINDOWS:
        summ = json.load(open(os.path.join(LP, sfile)))
        res = {r["id"]: r for r in csv.DictReader(open(os.path.join(LP, rfile)))}
        D = load_cached(summ)
        swaps = lp.parse_swaps(D["swaps"])
        mints, burns, cols, fp = lp.parse_pool(D["pool"])
        fp0 = summ["feeProtocol"]["start"]
        path = lp.Path(swaps, [e for e in fp if e["block"] >= D["sb"]], (fp0 & 15, fp0 >> 4))
        # offline replacement for the archive eth_call that gives a direct position's liquidity at window start:
        # minimal start liquidity that keeps the running sum non-negative (exact for positions that were ever closed).
        npm_l = lp.NPM.lower()
        evs = {}
        for kd, rows in (("m", mints), ("b", burns)):
            for r in rows:
                if r["owner"] != npm_l:
                    evs.setdefault((r["owner"], r["tl"], r["tu"]), []).append((lp.pos_key(r["block"], r["li"]), r["liq"] if kd == "m" else -r["liq"]))
        l0 = {}
        for k, e in evs.items():
            run = mn = 0
            for _, d in sorted(e):
                run += d; mn = min(mn, run)
            l0[k] = -mn
        lp.pool_liquidity = lambda owner, tl, tu, block, l0=l0: l0.get((owner, tl, tu), 0)
        cands, _ = lp.build_positions(D, path)
        minter = {}
        for l in D["npm_mint"]:
            minter[int(l["topics"][3], 16)] = lp.topic_addr(l["topics"][2])
        n_ok = 0
        for c in cands:
            if c["id"] not in res:
                continue
            r = res[c["id"]]
            m, b = c["mint"], c["burn"]
            So, fo0, fo1, io = path.at(m["block"], m["li"])
            Sc, fc0, fc1, ic = path.at(b["block"], b["li"])
            dep_usd = float(r["deposit_usd"])
            a0, a1 = c["dep"]
            if abs((a0 + a1 / (So * So)) / 1e6 - dep_usd) > 1e-3 * max(1, dep_usd):
                print("deposit mismatch", c["id"]); continue
            L, sa, sbb = c["L"], 1.0001 ** (c["tl"] / 2), 1.0001 ** (c["tu"] / 2)
            t_open = m["ts"]
            dur = b["ts"] - t_open
            grid = [t for t in (GRID_FIRST, *range(GRID_STEP, dur, GRID_STEP)) if t < dur]
            gi = 0
            cf0 = cf1 = 0.0          # position's cumulative fees per unit L (token0 raw, token1 raw), in-range only
            prev = So
            rows = [(0, So, 0.0, 0.0, dep_usd)]
            def snap(t, S, i, f0, f1):
                V = (principal_usdc(L, sa, sbb, S) + L * f0 + L * f1 / (S * S)) / 1e6
                return (t, S, path.f0[i] - fo0, path.f1[i] - fo1, V)
            for i in range(io + 1, ic + 1):
                sw = swaps[i]
                s1 = sw["s"]
                # emit grid points that fall before this swap's timestamp, with state as of the previous swap
                while gi < len(grid) and t_open + grid[gi] < sw["ts"]:
                    rows.append(snap(grid[gi], prev, i - 1, cf0, cf1)); gi += 1
                if sw["a1"] > 0 and s1 > prev:
                    lo, hi = max(prev, sa), min(s1, sbb)
                    if hi > lo:
                        cf1 += (hi - lo) * lp.FEE_RATIO * path.sh1[i]
                elif sw["a0"] > 0 and s1 < prev:
                    lo, hi = max(s1, sa), min(prev, sbb)
                    if hi > lo:
                        cf0 += (1 / lo - 1 / hi) * lp.FEE_RATIO * path.sh0[i]
                prev = s1
            while gi < len(grid):
                rows.append(snap(grid[gi], prev, ic, cf0, cf1)); gi += 1
            rows.append(snap(dur, Sc, ic, cf0, cf1))
            for t, S, F0, F1, V in rows:
                ws.writerow([tag, c["id"], t, f"{S:.12g}", f"{F0:.12g}", f"{F1:.12g}", f"{V:.6f}"])
            owner = c.get("owner") or minter.get(int(c["id"].split(":")[1]), "unknown") if c["kind"] == "npm" else c["owner"]
            pos_rows.append([tag, c["id"], c["kind"], owner, t_open, dur, r["jit"], r["two_sided"], r["deposit_usd"],
                             r["gap_vs_par_bp"], r["outcome_usd"], r["par_usd"], f"{rows[-1][4]:.6f}"])
            check.append((float(r["outcome_usd"]), rows[-1][4], dep_usd))
            n_ok += 1
        print(f"{tag}: {n_ok} of {len(res)} results rows rebuilt", flush=True)
    out_series.close()
    with open(os.path.join(HERE, "positions.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["window", "id", "kind", "manager", "open_ts", "duration_s", "jit", "two_sided", "deposit_usd",
                    "gap_vs_par_bp_study", "outcome_usd_study", "par_usd_study", "outcome_usd_rebuilt"])
        w.writerows(pos_rows)
    err = sorted(abs(a - b) / d * 1e4 for a, b, d in check)
    print(f"final value rebuilt vs study outcome, |diff| in bp of deposit: median {err[len(err)//2]:.4f} p90 {err[int(len(err)*.9)]:.4f} p99 {err[int(len(err)*.99)]:.4f} max {err[-1]:.2f}")

if __name__ == "__main__":
    main()
