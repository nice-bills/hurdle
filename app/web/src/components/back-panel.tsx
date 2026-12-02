"use client";

import { useState, type ReactNode } from "react";
import { formatUnits, maxUint256, parseUnits, type Address } from "viem";
import { useQuery } from "@tanstack/react-query";
import { useAccount, usePublicClient, useReadContract, useReadContracts } from "wagmi";
import { backedCuratorAbi, backedCuratorV9Abi, erc20Abi } from "@/shared/abis";
import { ADDR, BACKED_START_BLOCK, BOND, CHAIN_ID } from "@/lib/chain";
import { fmtBond } from "@/lib/unit";
import { TxStatus, useTx } from "@/lib/tx";
import type { PoolState, VaultSummary } from "@/lib/types";
import { Balance, Disclosure, Note, Term, btn, inputCls, Address as Addr } from "./ui";
import { RebalanceForm } from "./actions";

const isBackedVault = (backed: string | undefined, vault: string) => Boolean(backed) && backed!.toLowerCase() === vault.toLowerCase();

/** Cheap check for lists and the vault page: is this vault's curator a BackedCurator for this very vault? */
export function useIsBacked(vault: string, curator: string): boolean {
  const r = useReadContract({
    chainId: CHAIN_ID,
    address: curator as Address,
    abi: backedCuratorAbi,
    functionName: "vault",
    query: { staleTime: Infinity, retry: false, enabled: /^0x[0-9a-fA-F]{40}$/.test(curator) },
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
      { chainId: CHAIN_ID, address: curator, abi: backedCuratorV9Abi, functionName: "premiumYieldBps" }, // v9 only: fails on older backed vaults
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
    premiumYieldBps: r.data?.[10]?.status === "success" ? Number(r.data[10].result as bigint) : null,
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

/** Backers = holders of hBACK, counted from Transfer logs since the factory's start block (client side, no indexer). */
function useBackerCount(backed: Address): number | null {
  const client = usePublicClient({ chainId: CHAIN_ID });
  const q = useQuery({
    queryKey: ["backer-count", backed.toLowerCase()],
    enabled: Boolean(client),
    refetchInterval: 30_000,
    retry: 1,
    queryFn: async () => {
      const ev = backedCuratorAbi.find((x) => x.type === "event" && x.name === "Transfer")!;
      const logs = await client!.getLogs({ address: backed, event: ev as never, fromBlock: BigInt(BACKED_START_BLOCK), toBlock: "latest" });
      const bal = new Map<string, bigint>();
      for (const l of logs as unknown as { args: { from: string; to: string; value: bigint } }[]) {
        const { from, to, value } = l.args;
        if (from !== "0x0000000000000000000000000000000000000000") bal.set(from, (bal.get(from) ?? 0n) - value);
        if (to !== "0x0000000000000000000000000000000000000000") bal.set(to, (bal.get(to) ?? 0n) + value);
      }
      return [...bal.values()].filter((v) => v > 0n).length;
    },
  });
  return q.data ?? null;
}

/** "Back" tab: stake behind this curator's bond through its BackedCurator (hBACK token). */
export function BackPanel({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const backed = vault.curator as Address;
  const s = useBackedState(backed);
  const count = useBackerCount(backed);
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
  const act = (label: string, fn: "claimCarry" | "reclaim") =>
    tx.run(label, { address: backed, abi: backedCuratorAbi, functionName: fn, args: [] } as never).then(() => s.refetch());

  return (
    <div className="space-y-4">
      <div className="rows rounded-2xl bg-bg-2 px-3">
        <Row k={<>Bond<Term t="bond" /></>} v={`${fmtBond(s.bondValue)} ${BOND.symbol}`} />
        <Row k={<>Your backing<Term t="backing" /></>} v={`${fmtBond(s.mine)} hBACK`} />
        <Row k={<>Bond per token<Term t="bond per token" /></>} v={s.supply > 0n ? `${fmtBond(s.perToken)} ${BOND.symbol}` : "–"} />
        <Row k="Backers" v={count ?? "–"} />
        {s.premiumYieldBps != null && (
          <>
            <Row k="Premium yield" v={`${(s.premiumYieldBps / 100).toFixed(2)}%/yr of the bond`} />
            <Row k="Carry" v="on top, varies" />
          </>
        )}
      </div>
      {!vault.fired ? (
        <>
          <div>
            <label htmlFor="back-amt" className="text-[13px] font-medium">Back with {BOND.symbol}</label>
            <input id="back-amt" inputMode="decimal" className={inputCls + " mt-1.5"} placeholder="0.0" value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
            <Balance onPick={s.bal > 0n ? () => setAmt(formatUnits(s.bal, BOND.decimals)) : undefined}>{fmtBond(s.bal)} {BOND.symbol}</Balance>
          </div>
          <button className={btn.primary + " w-full"} disabled={tx.busy || !v || v > s.bal} onClick={back}>
            {!v ? "Enter amount" : v > s.bal ? "Not enough " + BOND.symbol : "Back"}
          </button>
        </>
      ) : s.reclaimed ? (
        <button className={btn.primary + " w-full"} disabled={tx.busy || s.mine === 0n} onClick={() => tx.run("Redeeming…", { address: backed, abi: backedCuratorAbi, functionName: "redeem", args: [s.mine] }).then(() => s.refetch())}>
          Redeem {fmtBond(s.mine)} hBACK
        </button>
      ) : (
        <button className={btn.primary + " w-full"} disabled={tx.busy} onClick={() => act("Reclaiming…", "reclaim")}>Reclaim bond</button>
      )}
      {s.carry > 0n && (
        <button className={btn.ghost + " w-full"} disabled={tx.busy} onClick={() => act("Claiming…", "claimCarry")}>
          Claim carry · {fmtBond(s.carry)} {BOND.symbol}
        </button>
      )}
      <TxStatus state={tx.state} />
      <Disclosure>
        <div className="rows rounded-2xl bg-bg-2 px-3">
          <Row k="Operator" v={s.operator && s.operator !== "0x0000000000000000000000000000000000000000" ? <Addr value={s.operator} /> : "none"} />
          <Row k="Operator cut" v={`${s.cutBps / 100}%`} />
          <Row k="Bond vs first backer" v={s.supply > 0n ? `${sinceFirst >= 0 ? "+" : ""}${sinceFirst.toFixed(2)}%` : "–"} />
        </div>
        {isOp && !vault.fired && (
          <section className="pt-2">
            <h3 className="mb-3 text-[14px] font-semibold">Rebalance</h3>
            <RebalanceForm vault={vault} pool={pool} via={backed} />
          </section>
        )}
      </Disclosure>
    </div>
  );
}
