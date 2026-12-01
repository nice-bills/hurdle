"use client";

import { useState, type ReactNode } from "react";
import { formatUnits, maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import { backedCuratorAbi, erc20Abi } from "@/shared/abis";
import { ADDR, BOND, CHAIN_ID } from "@/lib/chain";
import { fmtBond } from "@/lib/unit";
import { TxStatus, useTx } from "@/lib/tx";
import type { PoolState, VaultSummary } from "@/lib/types";
import { Note, btn, inputCls, Address as Addr } from "./ui";
import { RebalanceForm } from "./actions";

const isBackedVault = (backed: string | undefined, vault: string) => Boolean(backed) && backed!.toLowerCase() === vault.toLowerCase();

/** Cheap check for lists and the vault page: is this vault's curator a BackedCurator for this very vault? */
export function useIsBacked(vault: string, curator: string): boolean {
  const r = useReadContract({
    chainId: CHAIN_ID,
    address: curator as Address,
    abi: backedCuratorAbi,
    functionName: "vault",
    query: { staleTime: Infinity, retry: false },
  });
  return isBackedVault(r.data as string | undefined, vault);
}

export function BackedBadge({ vault, curator }: { vault: string; curator: string }) {
  const backed = useIsBacked(vault, curator);
  if (!backed) return null;
  return <span className="rounded-full bg-bg-2 px-2 py-0.5 text-[11.5px] font-medium text-ink-2">Backed</span>;
}

function useBackedState(curator: Address) {
  const { address } = useAccount();
  const me = address ?? ADDR.factory;
  const c = { chainId: CHAIN_ID, address: curator, abi: backedCuratorAbi } as const;
  const r = useReadContracts({
    allowFailure: true,
    query: { enabled: true, refetchInterval: 10_000 },
    contracts: [
      { ...c, functionName: "operator" },
      { ...c, functionName: "operatorCutBps" },
      { ...c, functionName: "bondValue" },
      { ...c, functionName: "bondPerToken" },
      { ...c, functionName: "totalSupply" },
      { ...c, functionName: "reclaimed" },
      { ...c, functionName: "balanceOf", args: [me] },
      { ...c, functionName: "pendingCarry", args: [me] },
      { chainId: CHAIN_ID, address: BOND.address, abi: erc20Abi, functionName: "balanceOf", args: [me] },
      { chainId: CHAIN_ID, address: BOND.address, abi: erc20Abi, functionName: "allowance", args: [me, curator] },
    ],
  });
  const g = <T,>(i: number, d: T) => (r.data?.[i]?.status === "success" ? (r.data[i].result as T) : d);
  return {
    address,
    operator: g<string>(0, ""),
    cutBps: Number(g<number>(1, 0)),
    bondValue: g<bigint>(2, 0n),
    perToken: g<bigint>(3, 0n),
    supply: g<bigint>(4, 0n),
    reclaimed: g<boolean>(5, false),
    mine: g<bigint>(6, 0n),
    carry: g<bigint>(7, 0n),
    bal: g<bigint>(8, 0n),
    allow: g<bigint>(9, 0n),
    refetch: r.refetch,
  };
}

function Row({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 text-[13.5px]">
      <span className="text-ink-2">{k}</span>
      <span className="num text-right font-medium">{v}</span>
    </div>
  );
}

/** "Back" tab: stake behind this curator's bond through its BackedCurator (hBACK token). */
export function BackPanel({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const backed = vault.curator as Address;
  const s = useBackedState(backed);
  const tx = useTx("back");
  const [amt, setAmt] = useState("");
  let v: bigint | null = null;
  try { v = amt.trim() ? parseUnits(amt.trim() as `${number}`, BOND.decimals) : null; } catch { v = null; }
  if (v !== null && v <= 0n) v = null;
  const isOp = Boolean(s.address && s.operator && s.address.toLowerCase() === s.operator.toLowerCase());
  const one = 10n ** BigInt(BOND.decimals);
  const sinceFirst = s.supply > 0n ? Number(((s.perToken - one) * 10_000n) / one) / 100 : 0;

  const back = async () => {
    if (s.allow < v!) {
      const ok = await tx.run("Approving…", { address: BOND.address, abi: erc20Abi, functionName: "approve", args: [backed, maxUint256] });
      if (!ok) return void s.refetch();
    }
    const rc = await tx.run("Backing…", { address: backed, abi: backedCuratorAbi, functionName: "back", args: [v!] });
    if (rc) setAmt("");
    s.refetch();
  };
  const act = (label: string, fn: "claimCarry" | "reclaim", args: readonly unknown[] = []) =>
    tx.run(label, { address: backed, abi: backedCuratorAbi, functionName: fn, args } as never).then(() => s.refetch());

  return (
    <div className="space-y-4">
      <div className="rows rounded-2xl bg-bg-2 px-3">
        <Row k="Bond" v={`${fmtBond(s.bondValue)} ${BOND.symbol}`} />
        <Row k="Your backing" v={`${fmtBond(s.mine)} hBACK`} />
        <Row k="Bond per token" v={s.supply > 0n ? `${fmtBond(s.perToken)} ${BOND.symbol}` : "–"} />
        <Row k="Your carry to claim" v={`${fmtBond(s.carry)} ${BOND.symbol}`} />
      </div>
      {!vault.fired ? (
        <>
          <div>
            <label htmlFor="back-amt" className="text-[13px] font-medium">Back with {BOND.symbol}</label>
            <input id="back-amt" inputMode="decimal" className={inputCls + " mt-1.5"} placeholder="0.0" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
            <p className="mt-1 text-[12.5px] text-ink-2">Balance {fmtBond(s.bal)} {BOND.symbol}. Your bond pays depositors first if the curator misses par.</p>
          </div>
          <button className={btn.primary + " w-full"} disabled={tx.busy || !v || v > s.bal} onClick={back}>
            {!v ? "Enter amount" : v > s.bal ? "Not enough " + BOND.symbol : s.allow < v ? "Approve and back" : "Back"}
          </button>
        </>
      ) : s.reclaimed ? (
        <button className={btn.primary + " w-full"} disabled={tx.busy || s.mine === 0n} onClick={() => tx.run("Redeeming…", { address: backed, abi: backedCuratorAbi, functionName: "redeem", args: [s.mine] }).then(() => s.refetch())}>
          Redeem {fmtBond(s.mine)} hBACK
        </button>
      ) : (
        <>
          <Note tone="bad">The curator was fired. Reclaim returns what is left of the bond once the vault is parked, one epoch after firing.</Note>
          <button className={btn.primary + " w-full"} disabled={tx.busy} onClick={() => act("Reclaiming…", "reclaim")}>Reclaim bond</button>
        </>
      )}
      <button className={btn.ghost + " w-full"} disabled={tx.busy || s.carry === 0n} onClick={() => act("Claiming…", "claimCarry")}>
        Claim carry
      </button>
      <TxStatus state={tx.state} />
      <div className="rows rounded-2xl bg-bg-2 px-3">
        <Row k="Operator" v={s.operator && s.operator !== "0x0000000000000000000000000000000000000000" ? <Addr value={s.operator} /> : "none"} />
        <Row k="Operator cut" v={`${s.cutBps / 100}%`} />
        <Row k="Bond per token vs first backer" v={s.supply > 0n ? `${sinceFirst >= 0 ? "+" : ""}${sinceFirst.toFixed(2)}%` : "–"} />
      </div>
      <p className="px-1 text-[12.5px] leading-relaxed text-ink-2">
        The last figure is the bond only, not carry, and later backers entered at other prices. hBACK is a plain token you can sell: the bond is locked until firing.
      </p>
      {isOp && !vault.fired && (
        <section className="border-t border-line pt-4">
          <h3 className="mb-3 text-[14px] font-semibold">Operator: rebalance</h3>
          <RebalanceForm vault={vault} pool={pool} via={backed} />
        </section>
      )}
    </div>
  );
}
