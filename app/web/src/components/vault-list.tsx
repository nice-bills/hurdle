"use client";

import Link from "next/link";
import { DEPOSIT_WINDOW } from "@/lib/chain";
import { fmtSignedPct, short } from "@/lib/format";
import { BOND_IS_WETH } from "@/lib/chain";
import { money, useUnit, type Unit } from "@/lib/unit";
import type { VaultSummary } from "@/lib/types";
import { nameOverride, useNameOverrides } from "@/lib/vault-names";
import { BondMeter, Chip, StatusPill, useNow } from "./ui";
import { Countdown } from "./motion";
import { BackedBadge } from "./back-panel";

export function epochInfo(v: Pick<VaultSummary, "epochStart" | "epochSeconds" | "fired">, now: number) {
  const end = v.epochStart + v.epochSeconds;
  const due = v.epochStart > 0 && now >= end;
  const windowOpen = v.epochStart > 0 && (now <= v.epochStart + DEPOSIT_WINDOW || due);
  return { end, due, windowOpen, left: end - now, windowLeft: v.epochStart + DEPOSIT_WINDOW - now };
}

/** Built-in name, else the curator's name (a just-saved one shows before the server catches up), else the address. */
export function vaultName(v: Pick<VaultSummary, "label" | "address" | "builtin">) {
  const o = v.builtin ? undefined : nameOverride(v.address);
  return (o !== undefined ? o : v.label) ?? `Vault ${short(v.address, 3)}`;
}

/** Depositors and strategy minus par, in points of starting capital, in the chosen unit's basis. */
export function vsPar(v: Pick<VaultSummary, "cumulative">, unit: Unit) {
  const c = v.cumulative;
  if (!c) return null;
  return unit === "usd"
    ? { you: c.depositorUsd - c.parUsd, strat: c.strategyUsd - c.parUsd, youAbs: c.depositorUsd - 1, parAbs: c.parUsd - 1, stratAbs: c.strategyUsd - 1 }
    : { you: c.depositor - c.par, strat: c.strategy - c.par, youAbs: c.depositor - 1, parAbs: c.par - 1, stratAbs: c.strategy - 1 };
}

/** "+0.05 pts": a gap to par in points of starting capital. */
export const fmtPts = (f: number | null | undefined, d = 2) => fmtSignedPct(f, d).replace("%", " pts");

export function Monogram({ name, size = 36 }: { name: string; size?: number }) {
  return (
    <span aria-hidden className="grid shrink-0 place-items-center rounded-full bg-bg-2 font-semibold text-ink" style={{ width: size, height: size, fontSize: size * 0.4 }}>
      {/^Vault 0x/.test(name) ? "V" : name[0]?.toUpperCase()}
    </span>
  );
}

/** One vault as a dense row: name and status on the left, the one number that matters (you vs par) on the right.
 *  Wider screens add deposits and bond columns. */
export function VaultRow({ v, price, bondIsWeth = BOND_IS_WETH }: { v: VaultSummary; price: number; bondIsWeth?: boolean }) {
  const { unit } = useUnit();
  const g = vsPar(v, unit);
  useNameOverrides();
  const name = vaultName(v);
  return (
    <Link href={`/vaults/${v.address}`} className="flex items-center gap-3 px-4 py-3.5 transition-colors hover:bg-bg-2 sm:grid sm:grid-cols-[minmax(0,1fr)_120px_100px_110px]">
      <span className="flex min-w-0 flex-1 items-center gap-3">
        <Monogram name={name} size={34} />
        <span className="min-w-0">
          <span className="flex items-center gap-2"><span className="truncate text-[15px] font-medium">{name}</span><BackedBadge vault={v.address} curator={v.curator} /></span>
          {v.status !== "ACTIVE" && <span className={`block text-[12.5px] ${v.status === "FIRED" ? "text-bad" : "text-ice"}`}>{v.status === "FIRED" ? "Fired" : "Frozen"}</span>}
        </span>
      </span>
      <span className="num hidden text-right text-[14px] text-ink-2 sm:block">{money(v.nav, price, unit, 4, bondIsWeth)}</span>
      <span className="num hidden text-right text-[14px] text-ink-2 sm:block">{v.bondBps != null ? `${(v.bondBps / 100).toFixed(1)}%` : "–"}</span>
      <span className={`num text-right text-[16px] font-medium ${g && g.you < -0.00005 ? "text-bad" : ""}`}>{g ? fmtPts(g.you) : <span className="text-[14px] text-ink-3">new</span>}</span>
    </Link>
  );
}

/** `price` = USD per ETH at the hook TWAP (what the contract marks NAV at). */
export function VaultList({ vaults, price, bondIsWeth = BOND_IS_WETH }: { vaults: VaultSummary[]; price: number; compact?: boolean; bondIsWeth?: boolean }) {
  return (
    <div className="card overflow-hidden p-0">
      <div className="flex justify-between px-4 pb-1 pt-3 text-[12.5px] text-ink-3 sm:grid sm:grid-cols-[minmax(0,1fr)_120px_100px_110px]">
        <span>Vault</span>
        <span className="hidden text-right sm:block">Deposits</span>
        <span className="hidden text-right sm:block">Bond</span>
        <span className="text-right">You vs par</span>
      </div>
      <ul className="stagger divide-y divide-line">
        {vaults.map((v) => (
          <li key={v.address}>
            <VaultRow v={v} price={price} bondIsWeth={bondIsWeth} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function VaultListSkeleton({ rows = 2 }: { rows?: number; compact?: boolean }) {
  return (
    <div className="card divide-y divide-line overflow-hidden p-0" aria-busy="true" aria-label="Loading vaults">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center gap-3 px-4 py-3.5">
          <span className="skeleton block h-[34px] w-[34px] rounded-full" />
          <span className="skeleton block h-4 w-32" />
          <span className="skeleton ml-auto block h-4 w-14" />
        </div>
      ))}
    </div>
  );
}
