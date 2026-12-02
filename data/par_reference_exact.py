"""Exact par reference (v9): data/par_reference.py with NO fee cap, for the three real weeks that matter.
The 2026-10-24 week (138% vol) is the one where the v8 80% APR cap clipped par (6 of 831 hourly settlements); 2026-10-24-tail is its last 31 hours (data/weeks, same swaps), which holds all six clipped hours and is small enough for the default test run.
  python3 -I data/par_reference_exact.py generate   # writes data/par_reference_exact/<week>.csv
  python3 -I data/par_reference_exact.py check      # fails if a committed fixture differs from a fresh regeneration
Reads only the swap CSVs (see par_reference.py for the method)."""
import importlib.util, os, sys
from decimal import Decimal as D

HERE = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("par_reference", os.path.join(HERE, "par_reference.py"))
pr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pr)
pr.MAX_FEE_APR = D(10) ** 9  # no cap: par credits every fee a full-range LP would have earned
WEEKS = ["2026-10-24", "2026-10-24-tail", "2026-10-31", "2026-11-07"]


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "generate"
    d = os.path.join(pr.ROOT, "data", "par_reference_exact")
    os.makedirs(d, exist_ok=True)
    bad = 0
    for week in WEEKS:
        text = pr.render(week).replace("epochs at the fee cap: 0", "no fee cap (exact par)")
        p = os.path.join(d, f"{week}.csv")
        if mode == "generate":
            open(p, "w").write(text)
            print(f"wrote {p}")
        else:
            same = os.path.exists(p) and open(p).read() == text
            print(f"{p}: {'identical to a fresh regeneration' if same else 'DIFFERS'}")
            bad += not same
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
