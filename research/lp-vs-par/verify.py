#!/usr/bin/env python3
"""Hand-check positions end to end, independent of the bulk pipeline's matching logic.

Rerun:  python3 research/lp-vs-par/verify.py 1402650 1411670 1402907      (NPM tokenIds; needs the .cache from lp_vs_par.py)

For each tokenId it (1) re-reads the open and close transactions' RECEIPTS (not getLogs) for the raw amounts,
(2) reads slot0 and feeGrowthGlobal via archive eth_call at the open/close blocks, (3) recomputes par with
Hurdle's closed form  value1 = L*(2*s1 + dfg0*P1 + dfg1)  in Decimal, and (4) compares with results.csv.
"""
import csv, glob, gzip, json, os, sys
from decimal import Decimal as Dc, getcontext
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import lp_vs_par as lp
getcontext().prec = 60
HERE = lp.HERE
Q96, Q128 = Dc(2) ** 96, Dc(2) ** 128


def slot0(block):
    w = lp.words(lp.eth_call(lp.POOL, "0x3850c7bd", block))
    return Dc(int(w[0], 16)) / Q96


def fgg(block):
    return (Dc(int(lp.eth_call(lp.POOL, "0xf3058399", block), 16)) / Q128,
            Dc(int(lp.eth_call(lp.POOL, "0x46141319", block), 16)) / Q128)


def receipt_events(tx):
    r = lp.rpc("eth_getTransactionReceipt", [tx])
    return [l for l in r["logs"]]


def main(tids):
    npm = json.load(gzip.open(glob.glob(os.path.join(lp.CACHE, "npm_*.json.gz"))[0], "rt"))
    swaps = lp.parse_swaps(json.load(gzip.open(glob.glob(os.path.join(lp.CACHE, "swap_*.json.gz"))[0], "rt")))
    path = lp.Path(swaps, [], (4, 4))
    res = {r["id"]: r for r in csv.DictReader(open(os.path.join(HERE, "results.csv")))}
    for tid in tids:
        row = res[f"npm:{tid}"]
        print("=" * 100)
        print(f"NPM tokenId {tid}  ticks [{row['tick_lower']}, {row['tick_upper']}]")
        ev = {"inc": [], "dec": [], "col": []}
        for l in npm:
            if int(l["topics"][1], 16) != tid:
                continue
            ev[{lp.T_NPM_INC: "inc", lp.T_NPM_DEC: "dec", lp.T_NPM_COL: "col"}[l["topics"][0]]].append(l)
        inc, dec = ev["inc"][0], ev["dec"][0]
        # (1) receipts
        dep = None
        for l in receipt_events(inc["transactionHash"]):
            if l["address"].lower() == lp.POOL.lower() and l["topics"][0] == lp.T_MINT:
                w = lp.words(l["data"]); dep = (int(w[2], 16), int(w[3], 16)); mint_blk = int(l["blockNumber"], 16)
                mint_li = int(l["logIndex"], 16); L = int(w[1], 16)
        burn = None
        for l in receipt_events(dec["transactionHash"]):
            if l["address"].lower() == lp.POOL.lower() and l["topics"][0] == lp.T_BURN:
                w = lp.words(l["data"]); burn = (int(w[1], 16), int(w[2], 16)); burn_blk = int(l["blockNumber"], 16)
                burn_li = int(l["logIndex"], 16)
        col = [0, 0]
        for c in ev["col"]:
            if int(c["blockNumber"], 16) >= burn_blk or int(c["blockNumber"], 16) > mint_blk:
                w = lp.words(c["data"]); col[0] += int(w[1], 16); col[1] += int(w[2], 16)
        print(f"open  block {mint_blk}  tx {inc['transactionHash']}\n  deposited  USDC raw {dep[0]}  WETH wei {dep[1]}  liquidity {L}")
        print(f"close block {burn_blk}  tx {dec['transactionHash']}\n  burned     USDC raw {burn[0]}  WETH wei {burn[1]}")
        print(f"  collected total USDC raw {col[0]}  WETH wei {col[1]}   => fees = USDC {col[0]-burn[0]}  wei {col[1]-burn[1]}")
        # (2) archive state
        so_pre, sc_pre = slot0(mint_blk - 1), slot0(burn_blk - 1)
        fo, fc = fgg(mint_blk - 1), fgg(burn_blk - 1)
        # same block-boundary values from the swap reconstruction
        _, r0o, r1o, _ = path.end_of_block(mint_blk - 1)
        _, r0c, r1c, _ = path.end_of_block(burn_blk - 1)
        print(f"archive feeGrowthGlobal delta (end of blocks {mint_blk-1} -> {burn_blk-1}): token0/L {fc[0]-fo[0]:.6e}  token1/L {fc[1]-fo[1]:.6e}")
        print(f"swap-reconstructed delta over the same blocks:                          token0/L {r0c-r0o:.6e}  token1/L {r1c-r1o:.6e}")
        # (3) exact log-order values used by the pipeline vs archive-block values
        S_o, a0o, a1o, _ = path.at(mint_blk, mint_li)
        S_c, a0c, a1c, _ = path.at(burn_blk, burn_li)
        for tag, So, Sc, d0, d1 in (("archive block-boundary inputs", so_pre, sc_pre, fc[0] - fo[0], fc[1] - fo[1]),
                                    ("pipeline exact-log-order inputs", Dc(S_o), Dc(S_c), Dc(a0c - a0o), Dc(a1c - a1o))):
            Po, Pc = So * So, Sc * Sc
            v1 = Dc(dep[1]) + Dc(dep[0]) * Po              # capital in WETH wei at open price
            Lf = v1 / (2 * So)                              # full-range liquidity bought with it
            par1 = Lf * (2 * Sc + d0 * Pc + d1)             # Hurdle closed form
            par = par1 / Pc / Dc(1e6)
            dep_usd = (Dc(dep[0]) + Dc(dep[1]) / Po) / Dc(1e6)
            out = (Dc(col[0]) + Dc(col[1]) / Pc) / Dc(1e6)
            hodl = (Dc(dep[0]) + Dc(dep[1]) / Pc) / Dc(1e6)
            print(f"[{tag}]  ETH open ${1e12/float(Po):,.2f} close ${1e12/float(Pc):,.2f}\n"
                  f"   deposit ${dep_usd:,.2f}  outcome ${out:,.2f}  par ${par:,.2f}  hodl ${hodl:,.2f}  "
                  f"gap vs par {(out-par)/dep_usd*10000:,.1f} bp  vs hodl {(out-hodl)/dep_usd*10000:,.1f} bp")
        print(f"[results.csv]  deposit ${float(row['deposit_usd']):,.2f}  outcome ${float(row['outcome_usd']):,.2f}  "
              f"par ${float(row['par_usd']):,.2f}  hodl ${float(row['hodl_usd']):,.2f}  gap vs par {float(row['gap_vs_par_bp']):,.1f} bp")


if __name__ == "__main__":
    main([int(x) for x in sys.argv[1:]])
