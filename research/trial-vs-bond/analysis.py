#!/usr/bin/env python3
"""Stage 2: trial-filter backtest, depositor outcomes with and without a Hurdle bond, bond sizing.
Offline, stdlib only. Reads series.csv.gz + positions.csv (made by extract.py). Writes results.json.
Run:  python3 -I research/trial-vs-bond/analysis.py
"""
import csv, gzip, json, math, os, random, statistics
HERE = os.path.dirname(os.path.abspath(__file__))
BOOT = 2000
SEED = 20261201
H, D = 3600, 86400
CARRY = 0.20          # Hurdle carry on excess over par (README); depositors keep the rest
EPS = 1e-9


# ------------------------------------------------------------------ load
def load():
    pos = {}
    for r in csv.DictReader(open(os.path.join(HERE, "positions.csv"))):
        if r["jit"] == "1":
            continue
        pos[(r["window"], r["id"])] = dict(win=r["window"], id=r["id"], mgr=r["manager"], open_ts=int(r["open_ts"]),
                                           dur=int(r["duration_s"]), two=int(r["two_sided"]), dep=float(r["deposit_usd"]),
                                           kind=r["kind"], study_gap=float(r["gap_vs_par_bp_study"]))
    ser = {}
    with gzip.open(os.path.join(HERE, "series.csv.gz"), "rt") as f:
        for r in csv.DictReader(f):
            k = (r["window"], r["id"])
            if k in pos:
                ser.setdefault(k, []).append((int(r["t"]), float(r["S"]), float(r["F0"]), float(r["F1"]), float(r["V"])))
    for k, p in pos.items():
        p["rows"] = ser[k]
        p["tidx"] = {row[0]: i for i, row in enumerate(p["rows"])}
    return list(pos.values())


def par_ratio(a, b):
    """Full-range par per unit capital between grid rows a and b (closed form of research/benchmark-math.md)."""
    Sa, Sb = a[1], b[1]
    return (2 * Sb + (b[2] - a[2]) * Sb * Sb + (b[3] - a[3])) * Sa / (2 * Sb * Sb)


def seg_gap(p, i, j):
    """Position value ratio minus par ratio over rows i..j (a depositor entering at row i). >=0 beat par."""
    a, b = p["rows"][i], p["rows"][j]
    return b[4] / a[4] - par_ratio(a, b)


def idx_at_or_before(p, t):
    rows = p["rows"]
    lo = 0
    # rows are sorted by t
    import bisect
    return max(0, bisect.bisect_right([r[0] for r in rows], t) - 1)


# ------------------------------------------------------------------ bootstrap helpers
def boot(stat, n, rng, B=BOOT):
    out = []
    for _ in range(B):
        idx = rng.choices(range(n), k=n)
        v = stat(idx)
        if v is not None and not (isinstance(v, float) and math.isnan(v)):
            out.append(v)
    out.sort()
    if not out:
        return (None, None)
    return out[int(0.025 * (len(out) - 1))], out[int(round(0.975 * (len(out) - 1)))]


def pctile(xs, q):
    xs = sorted(xs)
    k = (len(xs) - 1) * q
    f = int(k); c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)


def wmean(vals, w):
    sw = sum(w)
    return sum(v * x for v, x in zip(vals, w)) / sw if sw else float("nan")


# ------------------------------------------------------------------ 1. trial backtest
def trial_sample(P, W, follow_cap, min_follow=H):
    """Positions that lived beyond the trial plus min_follow. Returns list of dicts with pass flag and later outcome."""
    out = []
    for p in P:
        if p["dur"] < W + min_follow:
            continue
        i0, iw = 0, p["tidx"][W]
        passed = seg_gap(p, i0, iw) >= 0
        t_end = min(p["dur"], W + follow_cap) if follow_cap else p["dur"]
        je = idx_at_or_before(p, t_end) if t_end < p["dur"] else len(p["rows"]) - 1
        if je <= iw:
            continue
        out.append(dict(p=p, passed=passed, beat=seg_gap(p, iw, je) >= 0, w=p["rows"][iw][4], two=p["two"],
                        win=p["win"], day=p["open_ts"] // D, mgr=p["mgr"]))
    return out


def lift_stats(S, rng, weighted=False, cluster=None):
    n = len(S)
    pas = [1 if s["passed"] else 0 for s in S]
    beat = [1 if s["beat"] else 0 for s in S]
    w = [s["w"] if weighted else 1.0 for s in S]
    def stats(idx):
        W = sum(w[i] for i in idx)
        wp = sum(w[i] for i in idx if pas[i]); wf = W - wp
        if wp == 0 or wf == 0 or W == 0:
            return None
        base = sum(w[i] for i in idx if beat[i]) / W
        cp = sum(w[i] for i in idx if pas[i] and beat[i]) / wp
        cf = sum(w[i] for i in idx if not pas[i] and beat[i]) / wf
        return dict(base=base, cp=cp, cf=cf, lift=cp / base if base else None, diff=cp - cf, share_pass=wp / W)
    pt = stats(list(range(n)))
    res = {"n": n, "n_pass": sum(pas), "n_fail": n - sum(pas)}
    if pt is None:
        return res
    # bootstrap (positions, or clusters of positions)
    if cluster is None:
        reps = []
        for _ in range(BOOT):
            r = stats(rng.choices(range(n), k=n))
            if r:
                reps.append(r)
    else:
        groups = {}
        for i, s in enumerate(S):
            groups.setdefault(s[cluster], []).append(i)
        keys = list(groups)
        reps = []
        for _ in range(BOOT):
            idx = [i for k in rng.choices(keys, k=len(keys)) for i in groups[k]]
            r = stats(idx)
            if r:
                reps.append(r)
    for k in pt:
        vals = sorted(r[k] for r in reps if r[k] is not None)
        lo = vals[int(0.025 * (len(vals) - 1))]; hi = vals[int(round(0.975 * (len(vals) - 1)))]
        res[k] = dict(est=pt[k], lo=lo, hi=hi)
    return res


def trial_backtest():
    P = LOADED
    out = {}
    rng = random.Random(SEED)
    for W, name in ((1800, "30min"), (D, "1day"), (7 * D, "7day")):
        for cap_name, cap in (("next7d", 7 * D), ("restoflife", None)):
            S = trial_sample(P, W, cap)
            key = f"{name}/{cap_name}"
            out[key] = dict(count=lift_stats(S, rng), capital=lift_stats(S, rng, weighted=True))
            if cap_name == "next7d":
                # adversarial cuts on the primary definition
                cuts = {
                    "deposit>=1k": [s for s in S if s["p"]["dep"] >= 1000],
                    "deposit>=10k": [s for s in S if s["p"]["dep"] >= 10000],
                    "two-sided": [s for s in S if s["two"]],
                    "one-sided": [s for s in S if not s["two"]],
                    "window=down": [s for s in S if s["win"] == "down"],
                    "window=rise": [s for s in S if s["win"] == "rise"],
                    "window=flat": [s for s in S if s["win"] == "flat"],
                }
                out[key]["cuts"] = {c: lift_stats(v, rng) for c, v in cuts.items() if len(v) >= 20}
                out[key]["day_cluster"] = lift_stats(S, rng, cluster="day")
                out[key]["manager_cluster"] = lift_stats(S, rng, cluster="mgr")
                # permutation placebo: shuffle pass labels within window, how often does a random label give diff >= observed?
                pt = lift_stats(S, random.Random(1))  # point only matters
                obs = pt["diff"]["est"] if "diff" in pt else None
                if obs is not None:
                    cnt = 0; R = 1000; prng = random.Random(SEED + 1)
                    byw = {}
                    for i, s in enumerate(S):
                        byw.setdefault(s["win"], []).append(i)
                    for _ in range(R):
                        lab = [None] * len(S)
                        for w_, ids in byw.items():
                            v = [S[i]["passed"] for i in ids]; prng.shuffle(v)
                            for i, x in zip(ids, v):
                                lab[i] = x
                        a = [S[i]["beat"] for i in range(len(S)) if lab[i]]
                        b = [S[i]["beat"] for i in range(len(S)) if not lab[i]]
                        if a and b and sum(a) / len(a) - sum(b) / len(b) >= obs:
                            cnt += 1
                    out[key]["perm_p_one_sided"] = (cnt + 1) / (R + 1)
    return out


def manager_backtest():
    """Repeat curators: trial = the manager's previous position (closed before this one opened) beat par over its life."""
    P = sorted(LOADED, key=lambda p: p["open_ts"])
    byk = {}
    for p in P:
        byk.setdefault(p["mgr"], []).append(p)
    pairs = []
    for m, ps in byk.items():
        if m == "unknown" or len(ps) < 2:
            continue
        for a, b in zip(ps, ps[1:]):
            if a["open_ts"] + a["dur"] > b["open_ts"] or a["dur"] < H or b["dur"] < H:
                continue
            ga = seg_gap(a, 0, len(a["rows"]) - 1)
            gb = seg_gap(b, 0, len(b["rows"]) - 1)
            pairs.append(dict(p=b, passed=ga >= 0, beat=gb >= 0, w=b["dep"], two=b["two"], win=b["win"],
                              day=b["open_ts"] // D, mgr=m))
    rng = random.Random(SEED + 2)
    n_mgr = len({s["mgr"] for s in pairs})
    return dict(n_managers=n_mgr, n_managers_ge2=sum(1 for ps in byk.values() if len(ps) >= 2),
                count=lift_stats(pairs, rng), capital=lift_stats(pairs, rng, weighted=True),
                manager_cluster=lift_stats(pairs, rng, cluster="mgr"), day_cluster=lift_stats(pairs, rng, cluster="day"))


# ------------------------------------------------------------------ 2/3. depositor outcomes
def run_depositor(p, i0, j, B=None):
    """Depositor enters at row i0, exits at row j. Returns dict with unprotected and (if B) Hurdle outcomes, capital=1."""
    rows = p["rows"]
    n_unp = rows[j][4] / rows[i0][4]
    pchain = 1.0
    gross_short = 0.0
    n_ep = 0; n_short_ep = 0
    eps = []
    for e in range(i0, j):
        q = rows[e + 1][4] / rows[e][4]
        pr = par_ratio(rows[e], rows[e + 1])
        eps.append((q, pr))
    for q, pr in eps:
        pchain *= pr
    res = dict(par=pchain, unp_gap=n_unp - pchain, unp_gap_oneshot=n_unp - par_ratio(rows[i0], rows[j]), n_ep=len(eps))
    if B is None:
        return res
    N, Bd, Def, fired = 1.0, B, 0.0, False
    cov_ep = 0; short_ep = 0; resid = 0.0; paid = 0.0; gross = 0.0; fired_at = None; peak_draw = 0.0
    for k, (q, pr) in enumerate(eps):
        if fired:
            N *= pr; continue
        s = N * (pr - q)
        if s > 0:
            short_ep += 1; gross += s
            pay = min(s, Bd)
            Bd -= pay; Def += pay; paid += pay
            if pay >= s - 1e-15:
                cov_ep += 1
            else:
                resid += s - pay
            N = N * q + pay
            peak_draw = max(peak_draw, B - Bd)
            if Bd <= 1e-15:
                fired = True; fired_at = k
        else:
            x = -s
            refill = min(x, Def)
            Bd += refill; Def -= refill
            N = N * pr + (x - refill) * (1 - CARRY)
    res.update(h_gap=N - pchain, fired=fired, short_ep=short_ep, cov_ep=cov_ep, resid=resid, paid=paid,
               gross_short=gross, peak_draw=peak_draw)
    return res


def depositor_pop(P, W, cap, B_list, require_pass=None):
    rows_out = []
    for p in P:
        if p["dur"] < W + H:
            continue
        iw = p["tidx"][W]
        if require_pass is not None and (seg_gap(p, 0, iw) >= 0) != require_pass:
            continue
        t_end = min(p["dur"], W + cap) if cap else p["dur"]
        j = idx_at_or_before(p, t_end) if t_end < p["dur"] else len(p["rows"]) - 1
        if j <= iw:
            continue
        r = dict(p=p, w=p["rows"][iw][4], runs={})
        r["unp"] = run_depositor(p, iw, j)
        for B in B_list:
            r["runs"][B] = run_depositor(p, iw, j, B)
        rows_out.append(r)
    return rows_out


def dist(vals, w=None):
    n = len(vals)
    below = [v < -EPS for v in vals]
    o = dict(n=n, mean=statistics.mean(vals), median=statistics.median(vals), p10=pctile(vals, .10), p5=pctile(vals, .05),
             below=sum(below) / n)
    if w:
        o["below_capw"] = sum(x for x, b in zip(w, below) if b) / sum(w)
        o["mean_capw"] = wmean(vals, w)
    bl = [v for v in vals if v < -EPS]
    o["mean_shortfall_if_below"] = -statistics.mean(bl) if bl else 0.0
    o["p95_shortfall"] = max(0.0, -pctile(vals, .05))
    return o


def dist_ci(vals, w, rng):
    n = len(vals)
    cis = {}
    for name, f in (("below", lambda idx: sum(vals[i] < -EPS for i in idx) / n),
                    ("mean", lambda idx: sum(vals[i] for i in idx) / n),
                    ("median", lambda idx: statistics.median([vals[i] for i in idx])),
                    ("p10", lambda idx: pctile([vals[i] for i in idx], .10))):
        cis[name] = boot(f, n, rng, B=BOOT if name != "median" and name != "p10" else 600)
    return cis


def arm(rows, getter, rng, with_ci=True):
    vals = [getter(r) for r in rows]
    w = [r["w"] for r in rows]
    o = dist(vals, w)
    if with_ci:
        o["ci"] = dist_ci(vals, w, rng)
    return o


def depositor_study(Bs=(0.02, 0.05, 0.10)):
    P = LOADED
    rng = random.Random(SEED + 3)
    out = {}
    for label, W, cap, req in (
        ("all positions, enter at open (no trial), horizon 7d", 0, 7 * D, None),
        ("passed 30-min trial, enter at +30min, horizon 7d", 1800, 7 * D, True),
        ("failed 30-min trial, enter at +30min, horizon 7d", 1800, 7 * D, False),
        ("passed 1-day trial, enter at +1d, horizon 7d", D, 7 * D, True),
        ("passed 7-day trial, enter at +7d, horizon 7d", 7 * D, 7 * D, True),
        ("passed 30-min trial, enter at +30min, rest of life", 1800, None, True),
        ("all positions, enter at open, rest of life", 0, None, None),
    ):
        R = depositor_pop(P, W, cap, list(Bs), req)
        if not R:
            continue
        o = dict(n=len(R), capital_usd=sum(r["w"] for r in R))
        o["unprotected"] = arm(R, lambda r: r["unp"]["unp_gap"], rng)
        o["unprotected_vs_oneshot_par_below"] = sum(r["unp"]["unp_gap_oneshot"] < -EPS for r in R) / len(R)
        o["hurdle"] = {}
        for B in Bs:
            h = arm(R, lambda r, B=B: r["runs"][B]["h_gap"], rng)
            runs = [r["runs"][B] for r in R]
            sh_eps = sum(x["short_ep"] for x in runs)
            h.update(
                share_fully_covered=sum(x["resid"] <= 1e-12 for x in runs) / len(R),
                share_fired=sum(x["fired"] for x in runs) / len(R),
                epochs=sum(x["n_ep"] for x in runs), shortfall_epochs=sh_eps,
                epochs_fully_covered=(sum(x["cov_ep"] for x in runs) / sh_eps) if sh_eps else None,
                p95_gross_shortfall=pctile([x["gross_short"] for x in runs], .95),
                p95_residual=pctile([x["resid"] for x in runs], .95),
                p99_residual=pctile([x["resid"] for x in runs], .99),
                max_residual=max(x["resid"] for x in runs),
                mean_paid=statistics.mean(x["paid"] for x in runs),
                p95_peak_drawdown=pctile([x["peak_draw"] for x in runs], .95))
            # capital-weighted coverage
            wsum = sum(r["w"] for r in R)
            h["share_fully_covered_capw"] = sum(r["w"] for r in R if r["runs"][B]["resid"] <= 1e-12) / wsum
            o["hurdle"][f"{int(B*100)}%"] = h
        o["p95_unprotected_shortfall"] = max(0.0, -pctile([r["unp"]["unp_gap"] for r in R], .05))
        o["p99_unprotected_shortfall"] = max(0.0, -pctile([r["unp"]["unp_gap"] for r in R], .01))
        o["p95_gross_epoch_shortfall"] = pctile([max(0.0, 0) for _ in R], .5)  # placeholder removed below
        del o["p95_gross_epoch_shortfall"]
        out[label] = o
    # sensitivities for the headline comparison (30-min trial, 7d): size filters, window, capital weighting already in dist
    sens = {}
    for name, flt in (("deposit>=1k", lambda p: p["dep"] >= 1000), ("deposit>=10k", lambda p: p["dep"] >= 10000),
                      ("window=down", lambda p: p["win"] == "down"), ("window=rise", lambda p: p["win"] == "rise"),
                      ("window=flat", lambda p: p["win"] == "flat"), ("two-sided only", lambda p: p["two"] == 1)):
        Pf = [p for p in P if flt(p)]
        R = depositor_pop(Pf, 1800, 7 * D, [0.05], True)
        A = depositor_pop(Pf, 0, 7 * D, [0.05], None)
        if len(R) < 20:
            continue
        sens[name] = dict(n_pass=len(R), n_all=len(A),
                          passed_unprot_below=sum(r["unp"]["unp_gap"] < -EPS for r in R) / len(R),
                          all_unprot_below=sum(r["unp"]["unp_gap"] < -EPS for r in A) / len(A),
                          all_hurdle5_below=sum(r["runs"][0.05]["h_gap"] < -EPS for r in A) / len(A),
                          passed_hurdle5_below=sum(r["runs"][0.05]["h_gap"] < -EPS for r in R) / len(R),
                          passed_unprot_mean=statistics.mean(r["unp"]["unp_gap"] for r in R),
                          passed_unprot_p10=pctile([r["unp"]["unp_gap"] for r in R], .1))
    out["_sensitivity"] = sens
    return out


def main():
    global LOADED
    LOADED = load()
    print(f"{len(LOADED)} non-JIT positions loaded")
    res = dict(n_positions=len(LOADED), boot=BOOT, seed=SEED)
    res["trial"] = trial_backtest()
    res["manager"] = manager_backtest()
    res["depositors"] = depositor_study()
    json.dump(res, open(os.path.join(HERE, "results.json"), "w"), indent=1, default=float)
    print("wrote results.json")


if __name__ == "__main__":
    main()
