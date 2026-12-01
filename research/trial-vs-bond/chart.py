#!/usr/bin/env python3
"""Stage 3: pitch-deck chart (SVG by hand, PNG via rsvg-convert). Offline. Reads results.json from analysis.py.
Run:  python3 -I research/trial-vs-bond/chart.py     (needs rsvg-convert for the PNG; the SVG needs nothing)
"""
import json, os, subprocess
HERE = os.path.dirname(os.path.abspath(__file__))
R = json.load(open(os.path.join(HERE, "results.json")))["depositors"]
allp = R["all positions, enter at open (no trial), horizon 7d"]
p30 = R["passed 30-min trial, enter at +30min, horizon 7d"]
p1d = R["passed 1-day trial, enter at +1d, horizon 7d"]
bars = [
    ("No protection", "any curator, no filter", allp["unprotected"]["below"], allp["unprotected"]["ci"]["below"], allp["n"], "#8a94a6"),
    ("Passed a 30-minute trial", "the LostWax model", p30["unprotected"]["below"], p30["unprotected"]["ci"]["below"], p30["n"], "#8a94a6"),
    ("Passed a 1-day trial", "a stricter filter", p1d["unprotected"]["below"], p1d["unprotected"]["ci"]["below"], p1d["n"], "#8a94a6"),
    ("Hurdle, 5% bond", "bond pays the shortfall", allp["hurdle"]["5%"]["below"], allp["hurdle"]["5%"]["ci"]["below"], allp["n"], "#0b6e4f"),
]
W, H = 1600, 900
x0, x1, ytop, ybot = 150, 1500, 250, 680      # plot box
ymax = 0.70
def y(v): return ybot - (ybot - ytop) * v / ymax
bw = 210
gap = (x1 - x0 - bw * len(bars)) / (len(bars) + 1)
f = 'font-family="Liberation Sans, Helvetica, Arial, sans-serif"'
s = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" {f}>',
     f'<rect width="{W}" height="{H}" fill="#ffffff"/>',
     f'<text x="80" y="95" font-size="50" font-weight="700" fill="#14171f">After a trial, half of depositors still end below par.</text>',
     f'<text x="80" y="150" font-size="28" fill="#4a5262">Share of depositors who ended below a passive full-range LP ("par") within 7 days</text>',
     f'<text x="80" y="190" font-size="22" fill="#6b7384">Real Uniswap v3 ETH/USDC positions, three 30-day windows. Hurdle with a 5% bond: about 1 in 25.</text>']
for v in (0, 0.2, 0.4, 0.6):
    s.append(f'<line x1="{x0}" x2="{x1}" y1="{y(v):.1f}" y2="{y(v):.1f}" stroke="#e3e6ec" stroke-width="2"/>')
    s.append(f'<text x="{x0-18}" y="{y(v)+9:.1f}" font-size="24" text-anchor="end" fill="#6b7384">{int(v*100)}%</text>')
for i, (lab, sub, v, ci, n, col) in enumerate(bars):
    x = x0 + gap * (i + 1) + bw * i
    cx = x + bw / 2
    s.append(f'<rect x="{x:.1f}" y="{y(v):.1f}" width="{bw}" height="{ybot - y(v):.1f}" rx="6" fill="{col}"/>')
    s.append(f'<line x1="{cx:.1f}" x2="{cx:.1f}" y1="{y(ci[0]):.1f}" y2="{y(ci[1]):.1f}" stroke="#14171f" stroke-width="4"/>')
    for c in ci:
        s.append(f'<line x1="{cx-14:.1f}" x2="{cx+14:.1f}" y1="{y(c):.1f}" y2="{y(c):.1f}" stroke="#14171f" stroke-width="4"/>')
    s.append(f'<text x="{cx:.1f}" y="{y(ci[1])-16:.1f}" font-size="46" font-weight="700" text-anchor="middle" fill="{"#0b6e4f" if col == "#0b6e4f" else "#14171f"}">{v*100:.0f}%</text>')
    s.append(f'<text x="{cx:.1f}" y="{ybot+42}" font-size="27" font-weight="700" text-anchor="middle" fill="#14171f">{lab}</text>')
    s.append(f'<text x="{cx:.1f}" y="{ybot+74}" font-size="22" text-anchor="middle" fill="#6b7384">{sub}</text>')
    s.append(f'<text x="{cx:.1f}" y="{ybot+102}" font-size="20" text-anchor="middle" fill="#8a92a3">{n:,} positions</text>')
s.append(f'<line x1="{x0}" x2="{x1}" y1="{ybot}" y2="{ybot}" stroke="#14171f" stroke-width="3"/>')
s.append(f'<text x="80" y="{H-62}" font-size="20" fill="#6b7384">Whiskers: 95% bootstrap interval. Depositors enter after the trial and stay up to 7 days. Hurdle bond = 5% of capital;</text>')
s.append(f'<text x="80" y="{H-34}" font-size="20" fill="#6b7384">the curator is fired when it runs out, then the vault holds par. Simulated on past positions, fees included, gas ignored.</text>')
s.append('</svg>')
open(os.path.join(HERE, "chart.svg"), "w").write("\n".join(s))
try:
    subprocess.run(["rsvg-convert", "-w", "1600", "-o", os.path.join(HERE, "chart.png"), os.path.join(HERE, "chart.svg")], check=True)
except FileNotFoundError:
    print("rsvg-convert not found: SVG written, PNG skipped")
print([(b[0], round(b[2] * 100, 1)) for b in bars])
