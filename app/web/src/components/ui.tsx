"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { addrUrl, txUrl } from "@/lib/chain";
import { short } from "@/lib/format";
import type { DataSource, VaultStatus } from "@/lib/types";
import { IconAlert, IconCheck, IconCopy, IconExternal, IconSnow } from "./icons";
import { Flow } from "./motion";

export function useNow(intervalMs = 1000) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

export function StatusPill({ status, size = "md" }: { status: VaultStatus; size?: "sm" | "md" }) {
  const map = {
    ACTIVE: { cls: "text-good bg-good-soft", icon: <IconCheck size={12} strokeWidth={2.4} />, t: "Active" },
    FROZEN: { cls: "text-ice bg-ice-soft", icon: <IconSnow size={12} strokeWidth={2.2} />, t: "Frozen" },
    FIRED: { cls: "text-bad bg-bad-soft", icon: <IconAlert size={12} strokeWidth={2.2} />, t: "Fired" },
  }[status];
  return (
    <span className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full font-medium ${map.cls} ${size === "sm" ? "h-[22px] px-2 text-[11.5px]" : "h-[26px] px-2.5 text-[12.5px]"}`}>
      {map.icon}
      {map.t}
    </span>
  );
}

/** Small tinted chip, as in the reference ("+18.2%", "Paid", "Pending"). */
export function Chip({ tone = "grey", children, className = "" }: { tone?: "good" | "bad" | "grey" | "ink" | "ice"; children: ReactNode; className?: string }) {
  const cls = { good: "bg-good-soft text-good", bad: "bg-bad-soft text-bad", grey: "bg-bg-3 text-ink-2", ink: "bg-ink text-bg", ice: "bg-ice-soft text-ice" }[tone];
  return <span className={`inline-flex h-[22px] items-center whitespace-nowrap rounded-full px-2 text-[11.5px] font-medium ${cls} ${className}`}>{children}</span>;
}

/** Pill segmented control with a sliding white thumb. Buttons keep aria-pressed (or role=tab + aria-selected). */
export function Segmented<T extends string>({ value, onChange, options, label, tabs = false, className = "" }: {
  value: T; onChange: (v: T) => void; options: { v: T; label: ReactNode }[]; label: string; tabs?: boolean; className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const place = () => {
      const b = ref.current?.querySelector<HTMLButtonElement>(`[data-v="${value}"]`);
      if (b) setThumb({ x: b.offsetLeft, w: b.offsetWidth });
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    return () => ro.disconnect();
  }, [value, options.length]);
  return (
    <div ref={ref} role={tabs ? "tablist" : "group"} aria-label={label} className={`seg ${className}`}>
      {thumb && <span className="thumb" aria-hidden style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }} />}
      {options.map((o) => (
        <button
          key={o.v}
          type="button"
          data-v={o.v}
          {...(tabs ? { role: "tab", "aria-selected": value === o.v } : { "aria-pressed": value === o.v })}
          onClick={() => onChange(o.v)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Round white icon button (the reference's bell / plus / back). */
export function RoundButton({ label, children, onClick, className = "" }: { label: string; children: ReactNode; onClick?: () => void; className?: string }) {
  return (
    <button type="button" aria-label={label} onClick={onClick} className={`grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface text-ink transition-[transform,background-color] duration-150 hover:bg-bg-3 active:scale-95 ${className}`}>
      {children}
    </button>
  );
}

/** A number with its decimals in light grey ("$248" + ".9k"). */
export function Num({ value, className = "" }: { value: string; className?: string }) {
  // rolls digit by digit (NumberFlow) and counts up the first time it is seen
  return <Flow value={value} dim className={`num ${className}`} />;
}

export function Address({ value, kind = "address", chars = 4, className = "" }: { value: string; kind?: "address" | "tx"; chars?: number; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <span className={`inline-flex items-center gap-1 font-mono text-[12.5px] ${className}`}>
      <a href={kind === "tx" ? txUrl(value) : addrUrl(value)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:text-ink hover:underline" title={value}>
        {short(value, chars)}
        <IconExternal size={12} className="opacity-60" />
      </a>
      <button
        type="button"
        className="grid h-6 w-6 place-items-center rounded text-ink-3 transition-colors hover:bg-bg-3 hover:text-ink"
        onClick={() => {
          navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          });
        }}
        aria-label={copied ? "Copied" : `Copy ${kind}`}
      >
        {copied ? <IconCheck size={13} className="text-good" /> : <IconCopy size={13} />}
      </button>
    </span>
  );
}

/** Bond as % of NAV against the floor (minBondBps) and the fire line (half of it). Black fill, white tick marks. */
export function BondMeter({ bondBps, minBondBps, compact = false }: { bondBps: number | null; minBondBps: number; compact?: boolean }) {
  const floor = minBondBps / 100; // percent
  const fire = floor / 2;
  const v = bondBps == null ? null : bondBps / 100;
  const max = Math.max(floor * 3, (v ?? 0) * 1.15, 1);
  const pos = (x: number) => `${Math.min(100, Math.max(0, (x / max) * 100))}%`;
  const tone = v == null ? "bg-ink-3" : v < fire ? "bg-bad" : v < floor ? "bg-ice" : "bg-ink";
  return (
    <div className="w-full" role="meter" aria-valuenow={v ?? undefined} aria-valuemin={0} aria-valuemax={max} aria-label={`Bond ${v?.toFixed(2) ?? "unknown"}% of NAV, floor ${floor}%, fire line ${fire}%`}>
      <div className={`relative rounded-full bg-bg-3 ${compact ? "h-1" : "h-1.5"}`}>
        <div className="absolute inset-y-0 left-0 transition-[width] duration-700 ease-[var(--ease-out)]" style={{ width: v == null ? 0 : pos(v) }}>
          <div className={`grow-x h-full w-full rounded-full ${tone}`} />
        </div>
        {!compact && <span className="absolute -inset-y-1 w-[2px] -translate-x-1/2 rounded bg-surface shadow-[0_0_0_1px_var(--line-2)]" style={{ left: pos(floor) }} />}
        {!compact && <span className="absolute -inset-y-1 w-[2px] -translate-x-1/2 rounded bg-surface shadow-[0_0_0_1px_var(--bad)]" style={{ left: pos(fire) }} />}
      </div>
      {!compact && (
        <div className="relative mt-1.5 h-4 text-[11px] text-ink-2">
          <span className="absolute -translate-x-[3px] whitespace-nowrap" style={{ left: pos(fire) }}>
            <span className="text-bad">fire {fire}%</span> · floor {floor}%
          </span>
        </div>
      )}
    </div>
  );
}

export function SourceBadge({ source, head }: { source?: DataSource; head?: number }) {
  if (!source) return null;
  return (
    <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-2" title={source === "db" ? "Indexed by the Hurdle worker (Postgres) + live eth_call" : "Read straight from the chain (eth_getLogs + eth_call)"}>
      <span className={`h-1.5 w-1.5 rounded-full ${source === "db" ? "bg-good" : "bg-bar"}`} />
      {source === "db" ? "Indexed" : "Direct RPC"}
      {head ? <span className="num">· block {head.toLocaleString("en-US")}</span> : null}
    </span>
  );
}

/** true once `waiting` has stayed true for `ms`: lets a loading state give way to a plain "slow" note instead of
 *  leaving a placeholder up. Resets when the wait ends. */
export function useSlow(waiting: boolean, ms = 6000) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!waiting) return setSlow(false);
    const t = setTimeout(() => setSlow(true), ms);
    return () => clearTimeout(t);
  }, [waiting, ms]);
  return slow;
}

export function Skeleton({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`skeleton block ${className}`} />;
}

export function Panel({ title, aside, children, className = "", id }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={`card ${className}`}>
      {(title || aside) && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 pt-4 sm:px-5">
          {title && <h2 className="text-[16px] font-semibold tracking-[-0.02em]">{title}</h2>}
          {aside}
        </div>
      )}
      <div className="p-4 sm:p-5">{children}</div>
    </section>
  );
}

export function KV({ k, v, hint }: { k: ReactNode; v: ReactNode; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 text-[14px]">
      <span className="text-ink-2" title={hint}>{k}</span>
      <span className="num text-right font-medium">{v}</span>
    </div>
  );
}

export const btn = {
  primary:
    "inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 h-12 text-[15px] font-medium text-bg transition-[opacity,transform,background-color] duration-150 hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-bg-3 disabled:text-ink-3 disabled:opacity-100",
  ink:
    "inline-flex items-center justify-center gap-2 rounded-full bg-ink px-5 h-11 text-[15px] font-medium text-bg transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40",
  ghost:
    "inline-flex items-center justify-center gap-2 rounded-full bg-surface px-4 h-11 text-[14px] font-medium text-ink shadow-[inset_0_0_0_1px_var(--line-2)] transition-[background-color,transform] duration-150 hover:bg-bg-2 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50",
};

export const inputCls =
  "num h-12 w-full rounded-2xl border border-transparent bg-bg-2 px-4 text-[16px] text-ink outline-none transition-colors placeholder:text-ink-3 hover:border-line-2 focus:border-ink focus:bg-surface";

export function SignedValue({ v, children, className = "" }: { v: number | null | undefined; children: ReactNode; className?: string }) {
  const cls = v == null || Math.abs(v) < 5e-6 ? "text-ink" : v > 0 ? "text-good" : "text-bad";
  return <span className={`num ${cls} ${className}`}>{children}</span>;
}

export function Note({ tone = "info", children }: { tone?: "info" | "warn" | "bad" | "good"; children: ReactNode }) {
  const map = {
    info: "bg-bg-2 text-ink-2",
    warn: "bg-ice-soft text-ink",
    bad: "bg-bad-soft text-ink",
    good: "bg-good-soft text-ink",
  }[tone];
  return <div className={`rounded-2xl px-3.5 py-3 text-[13.5px] leading-snug ${map}`}>{children}</div>;
}

/** Wallet balance under an input, Uniswap style: small, right-aligned, tap to fill the max. Render only when connected. */
export function Balance({ children, onPick }: { children: ReactNode; onPick?: () => void }) {
  const cls = "num mt-1.5 block w-full text-right text-[12px] text-ink-2";
  return onPick ? (
    <button type="button" onClick={onPick} className={cls + " hover:text-ink hover:underline"}>{children}</button>
  ) : (
    <p className={cls}>{children}</p>
  );
}

/** A collapsed "Details" / "Advanced" row: secondary numbers and internals live here, out of the main view. */
export function Disclosure({ label = "Details", children, className = "" }: { label?: string; children: ReactNode; className?: string }) {
  return (
    <details className={`group ${className}`}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 rounded-full px-1 py-1 text-[13px] font-medium text-ink-2 hover:text-ink [&::-webkit-details-marker]:hidden">
        {label} <span aria-hidden className="transition-transform group-open:rotate-180">⌄</span>
      </summary>
      <div className="fade-in mt-2 space-y-3">{children}</div>
    </details>
  );
}

const GLOSSARY = {
  par: "What a passive full-range LP in the same pool earned. The curator guarantees you at least this.",
  bond: "Money the curator puts up. If the vault misses par, the bond pays depositors the difference.",
  backing: "Money you add to the curator's bond. It pays depositors first if the curator misses par, and earns you a share of the curator's carry.",
  "bond per token": "Bond left per hBACK token, carry not included. It falls when the bond pays a shortfall. hBACK can be sold: the bond itself is locked until the curator is fired.",
  floor: "The smallest bond allowed, as a % of deposits. Below it, deposits pause until the curator tops up.",
} as const;

/** A tiny "?" after a new term (par, bond, floor). Opens a one-sentence definition in the top layer. */
export function Term({ t }: { t: keyof typeof GLOSSARY }) {
  const id = `term-${t}${useId().replace(/:/g, "")}`;
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        aria-label={`What is ${t}?`}
        className="ml-1 inline-grid h-[18px] w-[18px] place-items-center rounded-full bg-bg-3 align-middle text-[11px] font-semibold leading-none text-ink-2 hover:text-ink"
      >
        ?
      </button>
      <span id={id} popover="auto" className="m-auto max-w-[300px] rounded-2xl bg-ink px-4 py-3 text-left text-[14px] font-normal leading-snug tracking-normal text-bg shadow-[var(--shadow)] backdrop:bg-black/20">
        <b className="font-semibold capitalize">{t}.</b> {GLOSSARY[t]}
      </span>
    </>
  );
}
