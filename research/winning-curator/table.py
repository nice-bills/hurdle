#!/usr/bin/env python3
"""Renders the table in research/winning-curator.md from the ROW lines the replay test prints.

Usage: script/winning-curator.sh > rows.txt; python3 -I research/winning-curator/table.py rows.txt
Reads only the file named on the command line. Prints the markdown table and the Solidity pins.
"""
import sys
from collections import OrderedDict

ORDER = ["Patient (+-10%)", "Chaser (+-2%)", "SKILL-A vol-band re-centre", "SKILL-B regime width",
         "SKILL-C momentum lean", "SKILL-D spike widen", "SKILL-E wide re-centre", "ORACLE (foresight)"]
rows = OrderedDict()
for line in open(sys.argv[1]):
    line = line.strip()
    if not line.startswith("ROW|"):
        continue
    f = line.split("|")
    week, name = f[1], f[2]
    v = [int(x) for x in f[3:12]]  # carry, carry/bond, paid, bondChg, net, net/bond, depLast, depMin, reb
    topups, fired = int(f[12]), f[13]
    rows.setdefault(week, {})[name] = dict(carry=v[0], carryBond=v[1], paid=v[2], bondChg=v[3], net=v[4],
                                           netBond=v[5], depLast=v[6], depMin=v[7], reb=v[8], topups=topups, fired=fired)

pct = lambda ppm: f"{ppm / 1e4:+.2f}%"
pct0 = lambda ppm: f"{ppm / 1e4:.2f}%"
pctb = lambda ppm: f"{ppm / 1e4:+.0f}%"

print("| Week | Curator | Carry, % NAV | Carry, % bond | Bond paid out (gross), % NAV | Bond change, % NAV | Curator net, % NAV | Net, % of bond | Depositors vs par, lowest settle (bp) | Depositors vs par, last settle | Rebalances |")
print("|---|---|---|---|---|---|---|---|---|---|---|")
for week, d in rows.items():
    for name in ORDER:
        r = d[name]
        tag = " (fired)" if r["fired"] == "fired" else ""
        print(f"| {week} | {name}{tag} | {pct0(r['carry'])} | {pctb(r['carryBond'])} | {pct0(r['paid'])} | {pct(r['bondChg'])} | {pct(r['net'])} | {pctb(r['netBond'])} | {r['depMin'] / 100:+.2f} | {pct(r['depLast'])} | {r['reb']} |")
weeks = list(rows)
n = len(weeks)
for name in ORDER:
    m = lambda k: sum(rows[w][name][k] for w in weeks) / n
    wins = sum(1 for w in weeks if rows[w][name]["net"] > 0)
    print(f"| **5-week mean** | **{name}** | {pct0(m('carry'))} | {pctb(m('carryBond'))} | {pct0(m('paid'))} | {pct(m('bondChg'))} | {pct(m('net'))} | {pctb(m('netBond'))} | {min(rows[w][name]['depMin'] for w in weeks) / 100:+.2f} (min) | {pct(m('depLast'))} | {m('reb'):.0f} |")
    print(f"<!-- {name}: positive net in {wins} of {n} weeks -->", file=sys.stderr)

print()
print("// Pins for _expected (carry, 1e-6 of NAV): A, B, C, D, E, ORACLE")
for w in weeks:
    vals = [rows[w][n]["carry"] for n in ORDER[2:]]
    print(f'        if (w == keccak256("{w}")) return [{", ".join(str(x) for x in vals)}];')
