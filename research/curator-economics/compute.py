#!/usr/bin/env python3
"""Curator return on bond from the Replay.t.sol CSVs (values are fractions of starting capital).
Run from the repo root:  python3 research/curator-economics/compute.py"""
import csv
W = [  # label, csv, chaser bond top-up (fraction of start NAV, from the test log "chaser top-up token1")
 ("2026-10-10 (-2.7%)", "research/curator-economics/replay-2026-10-10.csv", 0.0),
 ("2026-10-17 (-1.5%)", "research/curator-economics/replay-2026-10-17.csv", 0.0),
 ("2026-10-24 (-5.9%)", "research/curator-economics/replay-2026-10-24.csv", 0.0),
 ("2026-10-31 (-0.3%)", "demo/out/range-week.csv", 0.0),
 ("2026-11-07 (-13.8%)", "demo/out/down-week.csv", 0.0106),
]
print("| Week (ETH move) | Vault | Bond posted | Carry | Bond change | Curator net | Net / bond, week | Carry / bond, annualised | Fired |")
print("|---|---|---|---|---|---|---|---|---|")
for label, path, topup in W:
    rows = list(csv.DictReader(open(path)))
    days = (int(rows[-1]["t"]) - int(rows[0]["t"])) / 86400
    k = 365 / days
    for v, name in (("p", "Patient"), ("c", "Chaser")):
        g = lambda c: [int(r[f"{v}_{c}"]) / 1e18 for r in rows]
        bond, carry, fired = g("bond"), g("carry"), g("fired")
        tu = topup if v == "c" else 0.0
        b0 = bond[0] + tu                      # bond at risk: posted at start plus top-ups
        chg = bond[-1] - bond[0] - tu          # what is left minus what was put in
        net = carry[-1] + chg
        print(f"| {label} | {name} | {b0*100:.2f}% | {carry[-1]*100:.2f}% | {chg*100:+.2f}% | {net*100:+.2f}% | {net/b0*100:+.0f}% | {carry[-1]/b0*k*100:+.0f}% | {'yes' if max(fired)>0 else 'no'} |")
