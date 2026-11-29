#!/usr/bin/env python3
"""Share of concentrated Uniswap v3 ETH/USDC 0.05% LP positions (opened AND closed inside a 30-day
window) that ended worse than "par" = a passive full-range LP with the same capital and fee share.

Rerun:  python3 research/lp-vs-par/lp_vs_par.py            (window = 30 complete UTC days ending at the last UTC midnight)
        python3 research/lp-vs-par/lp_vs_par.py --end-date 2026-11-29 --days 30   (pinned, what the report used)

Free public RPCs only, no keys: rpc.mevblocker.io serves eth_getLogs (<=10k blocks) and archive eth_call.
Stdlib + requests. Raw logs are cached in research/lp-vs-par/.cache (git-ignored); a rerun with the same
window reuses them. Method and caveats: research/lp-vs-par.md.
"""
import argparse, bisect, calendar, csv, gzip, json, os, random, statistics, sys, time
from concurrent.futures import ThreadPoolExecutor
import requests

HERE = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(HERE, ".cache")
POOL = "0x88e6A0c2dDD26FEEb64F039a2c41296FcB3f5640"
NPM = "0xC36442b4a4522E871399CD717aBDD847Ab11FE88"
RPC = "https://rpc.mevblocker.io"          # logs + archive eth_call, no key
RPC_CALL_FALLBACK = "https://eth.drpc.org"  # archive eth_call only (its getLogs range is 100 blocks)
CHUNK = 10_000
FEE = 0.0005                               # pool fee tier 0.05%
FEE_RATIO = FEE / (1 - FEE)                # fee per unit of net input
Q96 = 2 ** 96
MIN_TICK, MAX_TICK = -887272, 887272

T_SWAP = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67"
T_MINT = "0x7a53080ba414158be7ec69b987b5fb7d07dee101fe85488f0853ae16239d0bde"
T_BURN = "0x0c396cd989a39f4459b5fa1aed6a9a8dcdbc45908acfd67e028cd568da98982c"
T_COLLECT = "0x70935338e69775456a85ddef226c395fb668b63fa0115f5f20610b388e6ca9c0"
T_SETFEEPROTO = "0x973d8d92bb299f4af6ce49b52a8adb85ae46b9f214c4c4fc06ac77401237b133"
T_NPM_INC = "0x3067048beee31b25b2f1681f88dac838c8bba36af25bfb2b7cf7473a5847e35f"
T_NPM_DEC = "0x26f6a048ee9138f2c0ce266f322cb99228e8d619ae2bff30c67f8dcf9d2377b4"
T_NPM_COL = "0x40d0efd1a53d60ecbf40971b9daf7dc90178c3aadc7aab1765632738fa8b8f01"
T_TRANSFER = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef"
ZERO_TOPIC = "0x" + "0" * 64


# ---------------------------------------------------------------- rpc
def rpc(method, params, url=RPC, tries=6):
    err = None
    for a in range(tries):
        try:
            r = requests.post(url, json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
                              timeout=60, headers={"User-Agent": "hurdle-research/1.0"})
            if r.status_code in (429, 500, 502, 503, 504):
                raise RuntimeError(f"HTTP {r.status_code}")
            d = r.json()
            if "error" in d:
                raise RuntimeError(json.dumps(d["error"])[:200])
            return d["result"]
        except Exception as e:  # noqa: BLE001
            err = e
            time.sleep(min(2 ** a, 15))
    raise RuntimeError(f"{method} failed: {err}")


def eth_call(to, data, block):
    for url in (RPC, RPC_CALL_FALLBACK):
        try:
            return rpc("eth_call", [{"to": to, "data": data}, hex(block)], url=url, tries=3)
        except RuntimeError:
            pass
    raise RuntimeError(f"eth_call failed at {block}")


def block_ts(n):
    return int(rpc("eth_getBlockByNumber", [hex(n), False])["timestamp"], 16)


def first_block_at(ts, head):
    lo, hi = 1, head
    while lo < hi:
        mid = (lo + hi) // 2
        if block_ts(mid) < ts:
            lo = mid + 1
        else:
            hi = mid
    return lo


def get_logs(name, address, topics, lo, hi):
    """Chunked eth_getLogs with an on-disk cache keyed by (name, lo, hi)."""
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, f"{name}_{lo}_{hi}.json.gz")
    if os.path.exists(path):
        with gzip.open(path, "rt") as f:
            return json.load(f)
    spans = [(b, min(b + CHUNK - 1, hi)) for b in range(lo, hi + 1, CHUNK)]

    def one(sp):
        try:
            return rpc("eth_getLogs", [{"address": address, "topics": topics,
                                        "fromBlock": hex(sp[0]), "toBlock": hex(sp[1])}], tries=3) or []
        except RuntimeError as e:   # result cap (10k logs): split the span and retry
            if ("10000" in str(e) or sp[1] - sp[0] > 1000) and sp[1] > sp[0]:   # result cap or flaky big range: split
                mid = (sp[0] + sp[1]) // 2
                return one((sp[0], mid)) + one((mid + 1, sp[1]))
            raise
    out = []
    with ThreadPoolExecutor(max_workers=4) as ex:
        for res in ex.map(one, spans):
            out.extend(res)
    seen, uniq = set(), []
    for l in out:
        k = (l["blockNumber"], l["logIndex"])
        if k not in seen:
            seen.add(k)
            uniq.append(l)
    with gzip.open(path, "wt") as f:
        json.dump(uniq, f)
    print(f"  {name}: {len(uniq)} logs ({lo}..{hi})", flush=True)
    return uniq


# ---------------------------------------------------------------- decoding
def words(data):
    d = data[2:]
    return [d[i:i + 64] for i in range(0, len(d), 64)]


def sint(w, bits=256):
    v = int(w, 16)
    return v - (1 << bits) if v >= (1 << (bits - 1)) else v


def topic_int24(t):
    v = int(t, 16) & 0xFFFFFF
    return v - (1 << 24) if v >= (1 << 23) else v


def topic_addr(t):
    return "0x" + t[-40:]


def base(l):
    return {"block": int(l["blockNumber"], 16), "li": int(l["logIndex"], 16), "tx": l["transactionHash"],
            "ts": int(l["blockTimestamp"], 16)}


def pos_key(b, li):
    return b * 1_000_000 + li


# ---------------------------------------------------------------- keccak (for pool position keys)
_RC = [0x0000000000000001, 0x0000000000008082, 0x800000000000808A, 0x8000000080008000, 0x000000000000808B,
       0x0000000080000001, 0x8000000080008081, 0x8000000000008009, 0x000000000000008A, 0x0000000000000088,
       0x0000000080008009, 0x000000008000000A, 0x000000008000808B, 0x800000000000008B, 0x8000000000008089,
       0x8000000000008003, 0x8000000000008002, 0x8000000000000080, 0x000000000000800A, 0x800000008000000A,
       0x8000000080008081, 0x8000000000008080, 0x0000000080000001, 0x8000000080008008]
_ROT = [[0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]]
_M = (1 << 64) - 1


def keccak256(data: bytes) -> bytes:
    rate = 136
    msg = bytearray(data) + b"\x01"
    msg += b"\x00" * ((-len(msg)) % rate)
    msg[-1] |= 0x80
    A = [[0] * 5 for _ in range(5)]
    for off in range(0, len(msg), rate):
        for i in range(rate // 8):
            A[i % 5][i // 5] ^= int.from_bytes(msg[off + 8 * i: off + 8 * i + 8], "little")
        for rnd in range(24):
            C = [A[x][0] ^ A[x][1] ^ A[x][2] ^ A[x][3] ^ A[x][4] for x in range(5)]
            D = [C[(x - 1) % 5] ^ (((C[(x + 1) % 5] << 1) | (C[(x + 1) % 5] >> 63)) & _M) for x in range(5)]
            for x in range(5):
                for y in range(5):
                    A[x][y] ^= D[x]
            B = [[0] * 5 for _ in range(5)]
            for x in range(5):
                for y in range(5):
                    r = _ROT[x][y]
                    v = A[x][y]
                    B[y][(2 * x + 3 * y) % 5] = ((v << r) | (v >> (64 - r))) & _M if r else v
            for x in range(5):
                for y in range(5):
                    A[x][y] = B[x][y] ^ ((~B[(x + 1) % 5][y]) & B[(x + 2) % 5][y])
            A[0][0] ^= _RC[rnd]
    out = b"".join(A[i % 5][i // 5].to_bytes(8, "little") for i in range(4))
    return out


def pool_position_key(owner, tl, tu):
    pk = bytes.fromhex(owner[2:]) + (tl & 0xFFFFFF).to_bytes(3, "big") + (tu & 0xFFFFFF).to_bytes(3, "big")
    return keccak256(pk).hex()


assert keccak256(b"").hex() == "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"


def pool_liquidity(owner, tl, tu, block):
    r = eth_call(POOL, "0x514ea4bf" + pool_position_key(owner, tl, tu), block)
    return int(r[2:66], 16)


# ---------------------------------------------------------------- data load
def load(end_date, days, head_override=None, tail_blocks=None):
    end_ts = calendar.timegm(time.strptime(end_date, "%Y-%m-%d"))
    start_ts = end_ts - days * 86400
    head = head_override or int(rpc("eth_blockNumber", []), 16)
    sb = first_block_at(start_ts, head)
    eb = first_block_at(end_ts, head) - 1
    if tail_blocks:
        head = min(head, eb + tail_blocks)   # older windows: look for late collects only this far past the window
    print(f"window {time.strftime('%F', time.gmtime(start_ts))}..{time.strftime('%F', time.gmtime(end_ts - 1))} UTC, "
          f"blocks {sb}..{eb}, event tail to head {head}", flush=True)
    swaps_raw = get_logs("swap", POOL, [T_SWAP], sb - 2000, eb)
    pool_raw = get_logs("pool", POOL, [[T_MINT, T_BURN, T_COLLECT, T_SETFEEPROTO]], sb, head)
    npm_raw = get_logs("npm", NPM, [[T_NPM_INC, T_NPM_DEC, T_NPM_COL]], sb, head)
    npm_mint = get_logs("npmtransfer", NPM, [T_TRANSFER, ZERO_TOPIC], sb, head)
    return dict(start_ts=start_ts, end_ts=end_ts, sb=sb, eb=eb, head=head, swaps=swaps_raw, pool=pool_raw,
                npm=npm_raw, npm_mint=npm_mint)


def parse_swaps(raw):
    rows = []
    for l in raw:
        w = words(l["data"])
        b = base(l)
        b.update(a0=sint(w[0]), a1=sint(w[1]), s=int(w[2], 16) / Q96, tick=sint(w[4], 256))
        rows.append(b)
    rows.sort(key=lambda r: pos_key(r["block"], r["li"]))
    return rows


def parse_pool(raw):
    mints, burns, cols, fp = [], [], [], []
    for l in raw:
        t = l["topics"]
        b = base(l)
        w = words(l["data"])
        if t[0] == T_MINT:
            b.update(owner=topic_addr(t[1]), tl=topic_int24(t[2]), tu=topic_int24(t[3]), sender=topic_addr(w[0]),
                     liq=int(w[1], 16), a0=int(w[2], 16), a1=int(w[3], 16))
            mints.append(b)
        elif t[0] == T_BURN:
            b.update(owner=topic_addr(t[1]), tl=topic_int24(t[2]), tu=topic_int24(t[3]), liq=int(w[0], 16),
                     a0=int(w[1], 16), a1=int(w[2], 16))
            burns.append(b)
        elif t[0] == T_COLLECT:
            b.update(owner=topic_addr(t[1]), tl=topic_int24(t[2]), tu=topic_int24(t[3]), recipient=topic_addr(w[0]),
                     a0=int(w[1], 16), a1=int(w[2], 16))
            cols.append(b)
        elif t[0] == T_SETFEEPROTO:
            b.update(new0=int(w[2], 16), new1=int(w[3], 16))
            fp.append(b)
    return mints, burns, cols, fp


# ---------------------------------------------------------------- fee growth reconstruction
class Path:
    """Spot price and cumulative full-range LP fee growth per unit liquidity, rebuilt from Swap events.

    A swap that moves sqrtPrice S0->S1 on token1-in earns L*(S1-S0)*f/(1-f) of fee for liquidity L that
    stays active through the whole move (exact for every step of a multi-tick swap, because
    net_in = L_step*dS and fee = net_in*f/(1-f)). Token0-in: dS is taken in 1/S. The protocol keeps 1/N
    of the fee when feeProtocol is N (LPs get 1-1/N). Protocol fee changes are replayed from SetFeeProtocol."""

    def __init__(self, swaps, fp_events, initial_fp):
        self.n0, self.n1 = initial_fp
        self.keys = [pos_key(r["block"], r["li"]) for r in swaps]
        self.s = [r["s"] for r in swaps]
        self.f0, self.f1 = [0.0] * len(swaps), [0.0] * len(swaps)
        self.sh0, self.sh1 = [1.0] * len(swaps), [1.0] * len(swaps)   # LP share of fee per swap (protocol keeps 1/N)
        fpk = [(pos_key(e["block"], e["li"]), e["new0"], e["new1"]) for e in fp_events]
        n0, n1, j = initial_fp[0], initial_fp[1], 0
        c0 = c1 = 0.0
        prev = swaps[0]["s"]
        for i, r in enumerate(swaps):
            while j < len(fpk) and fpk[j][0] < self.keys[i]:
                n0, n1 = fpk[j][1], fpk[j][2]
                j += 1
            s1 = r["s"]
            self.sh0[i], self.sh1[i] = 1 - (1 / n0 if n0 else 0), 1 - (1 / n1 if n1 else 0)
            if i:
                if r["a1"] > 0 and s1 > prev:      # token1 in, price (S) up
                    c1 += (s1 - prev) * FEE_RATIO * (1 - (1 / n1 if n1 else 0))
                elif r["a0"] > 0 and s1 < prev:    # token0 in, price down; fee is in token0 units per L
                    c0 += (1 / s1 - 1 / prev) * FEE_RATIO * (1 - (1 / n0 if n0 else 0))
            self.f0[i], self.f1[i] = c0, c1
            prev = s1

    def at(self, block, li):
        """(S, cumF0, cumF1) as of just before log (block, li)."""
        i = bisect.bisect_left(self.keys, pos_key(block, li)) - 1
        if i < 0:
            raise ValueError("no swap anchor before event")
        return self.s[i], self.f0[i], self.f1[i], i

    def end_of_block(self, block):
        i = bisect.bisect_left(self.keys, pos_key(block + 1, 0)) - 1
        return self.s[i], self.f0[i], self.f1[i], i


# ---------------------------------------------------------------- positions
def build_positions(D, path):
    mints, burns, cols, fp = parse_pool(D["pool"])
    in_win = lambda r: D["sb"] <= r["block"] <= D["eb"]
    npm_l = NPM.lower()
    # NPM logs
    inc, dec, ncol = [], [], []
    for l in D["npm"]:
        t, b, w = l["topics"], base(l), words(l["data"])
        tid = int(t[1], 16)
        if t[0] == T_NPM_INC:
            b.update(tid=tid, liq=int(w[0], 16), a0=int(w[1], 16), a1=int(w[2], 16)); inc.append(b)
        elif t[0] == T_NPM_DEC:
            b.update(tid=tid, liq=int(w[0], 16), a0=int(w[1], 16), a1=int(w[2], 16)); dec.append(b)
        else:
            b.update(tid=tid, recipient=topic_addr(w[0]), a0=int(w[1], 16), a1=int(w[2], 16)); ncol.append(b)
    minted_tids = {int(l["topics"][3], 16) for l in D["npm_mint"]}

    def index(rows, keyf):
        d = {}
        for r in rows:
            d.setdefault(keyf(r), []).append(r)
        return d
    # match NPM events to pool events in the same tx by (liquidity|amounts)
    pm = index([m for m in mints if m["owner"] == npl(npm_l)], lambda r: (r["tx"], r["liq"], r["a0"], r["a1"]))
    pb = index([b for b in burns if b["owner"] == npl(npm_l) and b["liq"] > 0], lambda r: (r["tx"], r["liq"], r["a0"], r["a1"]))
    pc = index([c for c in cols if c["owner"] == npl(npm_l)], lambda r: (r["tx"], r["a0"], r["a1"], r["recipient"]))
    by_tid = {}

    def attach(rows, idx, keyf, field):
        for r in rows:
            cand = idx.get(keyf(r))
            if cand:
                p = cand.pop(0)
                by_tid.setdefault(r["tid"], {"inc": [], "dec": [], "col": []})[field].append((r, p))
    attach(inc, pm, lambda r: (r["tx"], r["liq"], r["a0"], r["a1"]), "inc")
    attach(dec, pb, lambda r: (r["tx"], r["liq"], r["a0"], r["a1"]), "dec")
    attach(ncol, pc, lambda r: (r["tx"], r["a0"], r["a1"], r["recipient"]), "col")

    stats = {"npm_tokens_seen": len(by_tid)}
    cands = []
    ex = {}
    def drop(reason):
        ex[reason] = ex.get(reason, 0) + 1
    for tid, e in by_tid.items():
        if tid not in minted_tids or not e["inc"]:
            drop("npm: opened before window (or mint not seen)")
            continue
        if not e["dec"]:
            drop("npm: still open (or never decreased) at end")
            continue
        if len(e["inc"]) > 1:
            drop("npm: liquidity added more than once"); continue
        if len(e["dec"]) > 1:
            drop("npm: removed in more than one step"); continue
        (ir, im), (dr, dm) = e["inc"][0], e["dec"][0]
        if dr["liq"] != ir["liq"]:
            drop("npm: not fully closed"); continue
        if not (in_win(im) and in_win(dm)):
            drop("npm: open/close outside window"); continue
        cs = [pm_ for (_, pm_) in e["col"] if pos_key(pm_["block"], pm_["li"]) > pos_key(im["block"], im["li"])]
        cands.append(dict(id=f"npm:{tid}", kind="npm", tl=im["tl"], tu=im["tu"], L=ir["liq"], mint=im, burn=dm,
                          dep=(im["a0"], im["a1"]), out=(dm["a0"], dm["a1"]), cols=cs))
    # direct (non-NPM) owners: pool position key (owner, tl, tu). Split each key's event stream into episodes
    # (liquidity 0 -> ... -> 0), starting from the archive liquidity at the window start, so repeat openers
    # (JIT bots, rebalancers) count once per episode. Only 1 mint + 1 full burn episodes are scored.
    byk = {}
    for kind, rows in (("m", mints), ("b", burns), ("c", cols)):
        for r in rows:
            if r["owner"] == npl(npm_l):
                continue
            byk.setdefault((r["owner"], r["tl"], r["tu"]), []).append((kind, r))
    keys = [k for k, ev in byk.items() if any(kd == "m" for kd, _ in ev)]

    def l0(k):
        try:
            return pool_liquidity(k[0], k[1], k[2], D["sb"] - 1)
        except RuntimeError:
            return None
    with ThreadPoolExecutor(max_workers=6) as ex_:
        start_liq = dict(zip(keys, ex_.map(l0, keys)))
    for k in keys:
        own, tl, tu = k
        L = start_liq[k]
        if L is None:
            drop("direct: archive check failed"); continue
        evs = sorted(byk[k], key=lambda e: pos_key(e[1]["block"], e[1]["li"]))
        eps, cur, pending_cols = [], None, []
        for kd, r in evs:
            if kd == "m":
                if cur is None and L == 0:
                    cur = {"m": [], "b": [], "c": []}
                L += r["liq"]
                if cur is not None:
                    cur["m"].append(r)
            elif kd == "b" and r["liq"] > 0:
                L -= r["liq"]
                if cur is not None:
                    cur["b"].append(r)
                    if L == 0:
                        eps.append(cur); cur = None
            elif kd == "c":
                (cur["c"] if cur is not None else (eps[-1]["c"] if eps else [])).append(r)
        if cur is not None:
            drop("direct: still open at end")
        for e in eps:
            if len(e["m"]) != 1 or len(e["b"]) != 1:
                drop("direct: episode with several mints/burns"); continue
            m, bb = e["m"][0], e["b"][0]
            if not (in_win(m) and in_win(bb)):
                drop("direct: open/close outside window"); continue
            cs = [c for c in e["c"] if pos_key(c["block"], c["li"]) > pos_key(m["block"], m["li"])]
            cands.append(dict(id=f"pool:{own}:{tl}:{tu}:{m['block']}", kind="direct", owner=own, tl=tl, tu=tu,
                              L=m["liq"], mint=m, burn=bb, dep=(m["a0"], m["a1"]), out=(bb["a0"], bb["a1"]), cols=cs))
    stats["exclusions"] = ex
    return cands, stats


def npl(a):
    return a.lower()


# ---------------------------------------------------------------- valuation
def evaluate(c, path, swaps_s_unused=None):
    m, b = c["mint"], c["burn"]
    So, fo0, fo1, io = path.at(m["block"], m["li"])
    Sc, fc0, fc1, ic = path.at(b["block"], b["li"])
    Po, Pc = So * So, Sc * Sc
    a0, a1 = c["dep"]
    col0 = sum(x["a0"] for x in c["cols"]); col1 = sum(x["a1"] for x in c["cols"])
    b0, b1 = c["out"]
    if col0 < b0 or col1 < b1:       # principal not fully collected (tolerance 0: collect >= burn is exact)
        return None, "uncollected: collected < withdrawn principal"
    v_open_usd = (a0 + a1 / Po) / 1e6          # USDC value of deposit at the open price
    outcome = (col0 + col1 / Pc) / 1e6         # all tokens received (principal + fees), at close price
    hodl = (a0 + a1 / Pc) / 1e6
    # par: same capital (token1 value at open price) into full range at open; held to close with its fee share
    v1 = a1 + a0 * Po
    Lf = v1 / (2 * So)
    dfg0, dfg1 = fc0 - fo0, fc1 - fo1
    par1 = Lf * (2 * Sc + dfg0 * Pc + dfg1)
    par = par1 / Pc / 1e6
    fees_actual = ((col0 - b0) + (col1 - b1) / Pc) / 1e6
    nblk = b["block"] - m["block"]
    r = dict(id=c["id"], kind=c["kind"], tick_lower=c["tl"], tick_upper=c["tu"], open_block=m["block"],
             close_block=b["block"], open_ts=m["ts"], close_ts=b["ts"], duration_s=b["ts"] - m["ts"],
             jit=int(nblk <= 1), two_sided=int(a0 > 0 and a1 > 0), deposit_usd=v_open_usd, outcome_usd=outcome, par_usd=par, hodl_usd=hodl,
             fees_usd=fees_actual, gap_vs_par_bp=(outcome - par) / v_open_usd * 1e4,
             gap_vs_hodl_bp=(outcome - hodl) / v_open_usd * 1e4, beat_par=int(outcome >= par),
             beat_hodl=int(outcome >= hodl), open_price_usd=1e12 / Po if Po else 0, close_price_usd=1e12 / Pc,
             par_fees_usd=Lf * (dfg0 * Pc + dfg1) / Pc / 1e6, _io=io, _ic=ic, _Lf=Lf)
    return r, None


def model_fees_usd(c, path, swaps):
    """Fees a position of liquidity L should have earned from the swap path (in-range only), in USDC at close price."""
    So, _, _, io = path.at(c["mint"]["block"], c["mint"]["li"])
    Sc, _, _, ic = path.at(c["burn"]["block"], c["burn"]["li"])
    sa, sb_ = 1.0001 ** (c["tl"] / 2), 1.0001 ** (c["tu"] / 2)
    f0 = f1 = 0.0
    prev = path.s[io]
    for i in range(io + 1, ic + 1):
        r = swaps[i]; s1 = r["s"]
        if r["a1"] > 0 and s1 > prev:
            lo, hi = max(prev, sa), min(s1, sb_)
            if hi > lo:
                f1 += (hi - lo) * FEE_RATIO * path.sh1[i]
        elif r["a0"] > 0 and s1 < prev:
            lo, hi = max(s1, sa), min(prev, sb_)
            if hi > lo:
                f0 += (1 / lo - 1 / hi) * FEE_RATIO * path.sh0[i]
        prev = s1
    return c["L"] * (f0 * (Sc * Sc) + f1) / (Sc * Sc) / 1e6, f0, f1


# ---------------------------------------------------------------- stats
def pct(xs, q):
    xs = sorted(xs)
    k = (len(xs) - 1) * q
    f = int(k); c = min(f + 1, len(xs) - 1)
    return xs[f] + (xs[c] - xs[f]) * (k - f)


def wilson(k, n, z=1.96):
    if not n:
        return (0, 0)
    p = k / n
    den = 1 + z * z / n
    ctr = (p + z * z / (2 * n)) / den
    h = z * ((p * (1 - p) / n + z * z / (4 * n * n)) ** 0.5) / den
    return ctr - h, ctr + h


def summarize(rows, label):
    n = len(rows)
    if not n:
        return {"label": label, "n": 0}
    worse = [r for r in rows if not r["beat_par"]]
    W = sum(r["deposit_usd"] for r in rows)
    gaps = [r["gap_vs_par_bp"] for r in rows]
    hg = [r["gap_vs_hodl_bp"] for r in rows]
    lo, hi = wilson(len(worse), n)
    return {"label": label, "n": n, "tvl_usd": W,
            "worse_than_par_n": len(worse), "worse_than_par_pct": 100 * len(worse) / n,
            "worse_than_par_ci95": [100 * lo, 100 * hi],
            "worse_than_par_value_weighted_pct": 100 * sum(r["deposit_usd"] for r in worse) / W,
            "median_gap_vs_par_bp": statistics.median(gaps), "mean_gap_vs_par_bp": statistics.mean(gaps),
            "value_weighted_mean_gap_vs_par_bp": sum(r["gap_vs_par_bp"] * r["deposit_usd"] for r in rows) / W,
            "gap_vs_par_bp_pcts": {q: pct(gaps, q / 100) for q in (1, 5, 10, 25, 50, 75, 90, 95, 99)},
            "worse_than_hodl_pct": 100 * sum(1 for r in rows if not r["beat_hodl"]) / n,
            "worse_than_hodl_value_weighted_pct": 100 * sum(r["deposit_usd"] for r in rows if not r["beat_hodl"]) / W,
            "median_gap_vs_hodl_bp": statistics.median(hg),
            "median_duration_h": statistics.median(r["duration_s"] for r in rows) / 3600}


def histogram(gaps, edges):
    cnt = [0] * (len(edges) + 1)
    for g in gaps:
        cnt[bisect.bisect_right(edges, g)] += 1
    return cnt


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--end-date", help="UTC date (exclusive end, e.g. 2026-11-29); default = today")
    ap.add_argument("--days", type=int, default=30)
    ap.add_argument("--head", type=int, help="pin the head block used for the event tail (reproducibility)")
    ap.add_argument("--tail-blocks", type=int, help="limit the post-window collect lookahead (use for old windows)")
    ap.add_argument("--tag", default="", help="suffix for results/summary files (e.g. rise)")
    ap.add_argument("--model-sample", type=int, default=400, help="positions used for the fee-model check")
    a = ap.parse_args()
    end_date = a.end_date or time.strftime("%Y-%m-%d", time.gmtime())
    D = load(end_date, a.days, a.head, a.tail_blocks)
    swaps = parse_swaps(D["swaps"])
    mints, burns, cols, fp = parse_pool(D["pool"])
    fp0 = int(eth_call(POOL, "0x3850c7bd", D["sb"] - 1)[2:][5 * 64:6 * 64], 16)
    fpe = int(eth_call(POOL, "0x3850c7bd", D["eb"])[2:][5 * 64:6 * 64], 16)
    n0, n1 = fp0 & 15, fp0 >> 4
    print(f"swaps {len(swaps)}  feeProtocol(start)={fp0:#x} feeProtocol(end)={fpe:#x} SetFeeProtocol events in tail: {len(fp)}", flush=True)
    path = Path(swaps, [e for e in fp if e["block"] >= D["sb"]], (n0, n1))
    # archive cross-check of the reconstruction over the whole window (end-of-block states)
    g0s, g1s = [int(eth_call(POOL, s, blk), 16) for blk in (D["sb"] - 1, D["eb"]) for s in ("0xf3058399", "0x46141319")][0::2], \
               [int(eth_call(POOL, s, blk), 16) for blk in (D["sb"] - 1, D["eb"]) for s in ("0xf3058399", "0x46141319")][1::2]
    arch0 = (g0s[1] - g0s[0]) / 2 ** 128
    arch1 = (g1s[1] - g1s[0]) / 2 ** 128
    _, a_f0, a_f1, _ = path.end_of_block(D["eb"])
    _, b_f0, b_f1, _ = path.end_of_block(D["sb"] - 1)
    rec0, rec1 = a_f0 - b_f0, a_f1 - b_f1
    print(f"window fee growth/L  token0: archive {arch0:.6e} recon {rec0:.6e} ({rec0 / arch0:.4f}x)   "
          f"token1: archive {arch1:.6e} recon {rec1:.6e} ({rec1 / arch1:.4f}x)", flush=True)
    cands, st = build_positions(D, path)
    print(f"candidate positions (opened+closed in window, single add/remove): {len(cands)}", flush=True)
    rows, ex = [], dict(st["exclusions"])
    kept = []
    for c in cands:
        if c["tl"] <= -887200 and c["tu"] >= 887200:
            ex["full range (is par itself)"] = ex.get("full range (is par itself)", 0) + 1
            continue
        try:
            r, why = evaluate(c, path)
        except ValueError:
            ex["no swap anchor"] = ex.get("no swap anchor", 0) + 1; continue
        if r is None:
            ex[why] = ex.get(why, 0) + 1; continue
        if r["deposit_usd"] < 1:
            ex["deposit < $1"] = ex.get("deposit < $1", 0) + 1; continue
        rows.append(r); kept.append(c)
    # fee-model check on a deterministic sample of non-JIT positions
    random.seed(7)
    sample = [i for i, r in enumerate(rows) if not r["jit"] and r["duration_s"] > 600 and r["fees_usd"] > 0.5]
    sample = random.sample(sample, min(a.model_sample, len(sample)))
    ratios = []
    for i in sample:
        mf, _, _ = model_fees_usd(kept[i], path, swaps)
        if mf > 0:
            ratios.append(rows[i]["fees_usd"] / mf)
            rows[i]["model_fee_ratio"] = rows[i]["fees_usd"] / mf
    allr = rows
    jit = [r for r in rows if r["jit"]]
    main_rows = [r for r in rows if not r["jit"]]
    p_start, p_end = 1e12 / path.at(D["sb"], 0)[0] ** 2, 1e12 / path.end_of_block(D["eb"])[0] ** 2
    out = {"eth_usd_start": p_start, "eth_usd_end": p_end, "eth_move_pct": 100 * (p_end / p_start - 1), "window": {"start_ts": D["start_ts"], "end_ts": D["end_ts"], "start_block": D["sb"], "end_block": D["eb"],
                      "event_tail_head": D["head"]},
           "feeProtocol": {"start": fp0, "end": fpe, "events": len(fp)},
           "fee_growth_check": {"token0_recon_over_archive": rec0 / arch0, "token1_recon_over_archive": rec1 / arch1},
           "fee_model_check": {"n": len(ratios), "median_actual_over_model": statistics.median(ratios) if ratios else None,
                               "p10": pct(ratios, .1) if ratios else None, "p90": pct(ratios, .9) if ratios else None,
                               "share_within_5pct": (sum(1 for x in ratios if abs(x - 1) <= .05) / len(ratios)) if ratios else None},
           "exclusions": ex,
           "headline": summarize(main_rows, "non-JIT concentrated positions (headline)"),
           "jit": summarize(jit, "JIT-like (open and close <= 1 block apart), reported separately"),
           "all_incl_jit": summarize(allr, "all incl. JIT"),
           "sensitivity": [summarize([r for r in main_rows if r["deposit_usd"] >= x], f"non-JIT, deposit >= ${x:,}") for x in (100, 1_000, 10_000)]
           + [summarize([r for r in main_rows if r["two_sided"]], "non-JIT, two-sided deposit (both tokens at open)"),
              summarize([r for r in main_rows if not r["two_sided"]], "non-JIT, one-sided deposit (range order)"),
              summarize([r for r in main_rows if r["fees_usd"] > 0], "non-JIT, earned any fee (was ever in range)"),
              summarize([r for r in main_rows if r["fees_usd"] > 0 and r["duration_s"] >= 3600], "non-JIT, earned fees and open >= 1h")]
           + [summarize([r for r in main_rows if lo_ <= r["duration_s"] < hi_], f"non-JIT, duration {name}") for lo_, hi_, name in
              ((0, 3600, "<1h"), (3600, 86400, "1h-1d"), (86400, 7 * 86400, "1d-7d"), (7 * 86400, 10 ** 9, ">=7d"))],
           "hist_edges_bp": [-1000, -500, -200, -100, -50, -20, 0, 20, 50, 100, 200, 500, 1000],
           }
    dep_sorted = sorted((r["deposit_usd"] for r in main_rows), reverse=True)
    out["concentration"] = {"top1_share_of_deposits": dep_sorted[0] / sum(dep_sorted), "top10_share": sum(dep_sorted[:10]) / sum(dep_sorted),
                            "median_deposit_usd": statistics.median(dep_sorted)}
    out["hist_counts"] = histogram([r["gap_vs_par_bp"] for r in main_rows], out["hist_edges_bp"])
    out["hist_counts_value_weighted_usd"] = None
    cols_out = ["id", "kind", "tick_lower", "tick_upper", "open_block", "close_block", "open_ts", "close_ts", "duration_s",
                "jit", "two_sided", "open_price_usd", "close_price_usd", "deposit_usd", "outcome_usd", "par_usd", "hodl_usd",
                "fees_usd", "par_fees_usd", "gap_vs_par_bp", "gap_vs_hodl_bp", "beat_par", "beat_hodl"]
    with open(os.path.join(HERE, f"results{a.tag}.csv"), "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(cols_out)
        for r in sorted(rows, key=lambda r: r["open_block"]):
            w.writerow([f"{r[k]:.6f}" if isinstance(r[k], float) else r[k] for k in cols_out])
    with open(os.path.join(HERE, f"summary{a.tag}.json"), "w") as f:
        json.dump(out, f, indent=1, default=str)
    h = out["headline"]
    print(json.dumps({k: out[k] for k in ("window", "feeProtocol", "fee_growth_check", "fee_model_check", "exclusions", "concentration")}, indent=1))
    print(json.dumps(h, indent=1))
    print("JIT:", json.dumps(out["jit"]))
    for s in out["sensitivity"]:
        print(f"  {s['label']}: n={s['n']} worse={s.get('worse_than_par_pct', 0):.1f}% vw={s.get('worse_than_par_value_weighted_pct', 0):.1f}% med={s.get('median_gap_vs_par_bp', 0):.0f}bp")


if __name__ == "__main__":
    main()
