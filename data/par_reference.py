"""Independent reference par for the real-swap weeks: the fixture test/ParMatchesOffchain.t.sol checks against.

Why this exists: data/par_check.py reads the replay's own TWAP out of the Solidity output, so it cannot
catch a bug in the hook's oracle. This script uses NOTHING from the Solidity side: from the swap CSV alone
it re-derives, in exact arithmetic,
  1. the pool tick after every swap (Decimal log; cross-checked against the CSV's own `tick` column),
  2. the hook's TWAP: tick accumulator written once per block with the pre-swap tick, a ring of 32
     observations >= 60 s apart, 30-minute window with the v3-style linear interpolation, floor rounding
     (a re-implementation of HurdleHook's *documented* behaviour, not a port of its code),
  3. the price at that tick (Decimal: 1.0001^(tick/2) * 2^96, no TickMath constants),
  4. par: each settlement compounds (2 s1 + fees) / (2 s0) with fees per unit of full-range liquidity
     accrued by v4's swap-to-price rule (fee = in * f/(1-f)), capped at 80% APR of the epoch's start value.
Settlements follow the replay rule (test/Replay.t.sol): settle when the next row's t >= start + 3600
(then every 3600 s from that row), before that row's swap. Pool init is 700 s before the first row and
the first row's price is the pool's initial price; a rebalance swap at t0 is the block-t0 observation.

Usage
  python3 data/par_reference.py generate            # writes data/par_reference/<week>.csv for WEEKS
  python3 data/par_reference.py check               # regenerates in memory, fails if a committed fixture differs
Each fixture's first line is  # sha256_swaps=<hex of data/weeks/<week>.csv>  ; the Solidity test refuses
to run if the swap CSV it replays hashes differently, so fixture and replay data cannot drift apart.
Run with `python3 -I` (stdlib only).
"""
import csv, hashlib, os, sys
from decimal import Decimal as D, getcontext, ROUND_FLOOR

getcontext().prec = 80
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEEKS = ["2026-10-31", "2026-11-07"]  # the two weeks the README / demo use
FEE = D(500) / D(1_000_000)  # 0.05% pool fee
EPOCH = 3600
POOL_HISTORY = 700  # pool initialised this long before the first row (Replay.t.sol POOL_HISTORY)
RING = 32  # HurdleHook.OBSERVATION_CARDINALITY
RING_GAP = 60  # HurdleHook.OBSERVATION_INTERVAL
TWAP_WINDOW = 1800  # HurdleHook.TWAP_WINDOW
MIN_WINDOW = 600  # HurdleHook.MIN_TWAP_WINDOW
MAX_FEE_APR = D("0.8")  # HurdleVault.MAX_FEE_APR_BPS = 8000 for the 0.05% tier
YEAR = 365 * 86400
Q96 = D(2) ** 96
LN_1_0001 = D("1.0001").ln()


def tick_of(sqrt_x96):
    """Largest tick whose sqrt price <= sqrt_x96 (Decimal, exact to ~1e-70; a tie is not possible in practice)."""
    s = D(sqrt_x96) / Q96
    return int((2 * s.ln() / LN_1_0001).to_integral_value(rounding=ROUND_FLOOR))


def sqrt_at(tick):
    return (D("1.0001") ** D(tick)).sqrt()  # real sqrt price (not x96)


def check_tick(sqrt_x96, derived, csv_tick, block):
    """The CSV's tick column is Uniswap v3's. They differ only by v3's quirk: a swap that ends exactly ON a
    tick boundary moving down stores tick-1. Allow that, and only when the price really sits on the boundary
    (within one x96 unit); any other disagreement is a bug in this derivation."""
    if derived == csv_tick:
        return
    on_boundary = abs(sqrt_at(derived) * Q96 - D(sqrt_x96)) < 1
    assert csv_tick == derived - 1 and on_boundary, f"tick derivation disagrees with CSV at block {block}"


def trunc_div(a, b):
    q = abs(a) // abs(b)
    return q if (a >= 0) == (b > 0) else -q


class Oracle:
    """What the hook does, stated from its NatSpec: one accumulator update per block on the first swap,
    writing the tick that was live (pre-swap); ring entries >= 60 s apart; consult() over a window."""

    def __init__(self, t_init, tick_init):
        self.cum, self.last = 0, t_init
        self.ring = [(t_init, 0)]  # (timestamp, cumulative), oldest first, max RING
        self.tick = tick_init  # live tick (post the latest swap)

    def first_swap_of_block(self, t):
        if t <= self.last:
            return
        self.cum += self.tick * (t - self.last)
        self.last = t
        if t >= self.ring[-1][0] + RING_GAP:
            self.ring.append((t, self.cum))
            if len(self.ring) > RING:
                self.ring.pop(0)

    def _cum_at(self, target, now):
        if target >= self.last:
            return self.cum + self.tick * (target - self.last)
        before = self.ring[0]
        if target == before[0]:
            return before[1]
        for after in self.ring[1:]:
            if after[0] >= target:
                span = after[0] - before[0]
                return before[1] + trunc_div((after[1] - before[1]) * (target - before[0]), span)
            before = after
        span = self.last - before[0]  # between newest ring entry and the latest accumulator point
        return before[1] + trunc_div((self.cum - before[1]) * (target - before[0]), span)

    def twap_tick(self, now):
        avail = now - self.ring[0][0]
        assert avail >= MIN_WINDOW, "TWAP history too short"
        w = TWAP_WINDOW if avail >= TWAP_WINDOW else avail
        target = now - w
        assert target >= self.ring[0][0]
        cum_now = self.cum + (self.tick * (now - self.last) if now > self.last else 0)
        delta = cum_now - self._cum_at(target, now)
        return delta // w  # floor (the hook rounds toward negative infinity)


def reference(week):
    path = os.path.join(ROOT, "data", "weeks", f"{week}.csv")
    raw = open(path, "rb").read()
    digest = hashlib.sha256(raw).hexdigest()
    rows = list(csv.DictReader(raw.decode().splitlines()))
    t0 = int(rows[0]["timestamp"])
    s_first = int(rows[0]["sqrtPriceX96"])
    tick = tick_of(s_first)
    check_tick(s_first, tick, int(rows[0]["tick"]), rows[0]["block"])
    o = Oracle(t0 - POOL_HISTORY, tick)
    o.first_swap_of_block(t0)  # the vaults' rebalance swap at t0 is the first swap of block t0

    def twap_sqrt(now):
        k = o.twap_tick(now)
        return k, sqrt_at(k)

    k0, s0 = twap_sqrt(t0)
    out = [(0, t0, k0, s0, D(1))]
    par, last, f0, f1 = D(1), t0, D(0), D(0)
    s = D(s_first) / Q96  # last row's price (spot)
    next_settle = t0 + EPOCH
    capped = 0
    for r in rows[1:]:
        t = int(r["timestamp"])
        if t >= next_settle:
            k1, se = twap_sqrt(t)
            fees = f0 * se * se + f1
            cap = 2 * s0 * MAX_FEE_APR * (t - last) / YEAR
            if fees > cap:
                fees, capped = cap, capped + 1
            par *= (2 * se + fees) / (2 * s0)
            out.append((len(out), t, k1, se, par))
            last, s0, f0, f1, next_settle = t, se, D(0), D(0), t + EPOCH
        o.first_swap_of_block(t)
        s1x = int(r["sqrtPriceX96"])
        s1 = D(s1x) / Q96
        if s1 > s:  # token1 in
            f1 += (s1 - s) * FEE / (1 - FEE)
        elif s1 < s:  # token0 in
            f0 += (1 / s1 - 1 / s) * FEE / (1 - FEE)
        s = s1
        o.tick = tick_of(s1x)
        check_tick(s1x, o.tick, int(r["tick"]), r["block"])
    return digest, out, capped


def render(week):
    digest, out, capped = reference(week)
    lines = [
        f"# sha256_swaps={digest}",
        f"# generator: python3 -I data/par_reference.py generate   (source: data/weeks/{week}.csv; epochs at the fee cap: {capped})",
        "k,t,twapTick,twapSqrtPriceX96,par_e18",
    ]
    for k, t, tk, s, par in out:
        lines.append(f"{k},{t},{tk},{int((s * Q96).to_integral_value())},{int((par * D(10) ** 18).to_integral_value())}")
    return "\n".join(lines) + "\n"


def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "generate"
    d = os.path.join(ROOT, "data", "par_reference")
    os.makedirs(d, exist_ok=True)
    bad = 0
    for week in WEEKS:
        text = render(week)
        p = os.path.join(d, f"{week}.csv")
        if mode == "generate":
            open(p, "w").write(text)
            print(f"wrote {p} (t0 row + {text.count(chr(10)) - 4} settlements)")
        else:
            same = os.path.exists(p) and open(p).read() == text
            print(f"{p}: {'identical to a fresh regeneration' if same else 'DIFFERS'}")
            bad += not same
    sys.exit(1 if bad else 0)


if __name__ == "__main__":
    main()
