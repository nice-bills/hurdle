"use client";

/**
 * Hero direction A, "The Race": the featured vault's real settlements drawn as a hurdle race.
 * Par is the track; every hourly settle is a hurdle. The runner (depositors vs par) hops each one:
 * a beat clears it (post lights green), a miss knocks it over (post falls, "bond paid" pops) and the
 * bond lifts the runner back to par. Then it waits at the next hurdle with a live countdown.
 * Data: /api/overview (pick the vault) + /api/vaults/<addr> (series of Settled events).
 */

import Link from "next/link";
import NumberFlow from "@number-flow/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOverview, useVaultDetail } from "@/lib/hooks";
import { fmtSignedPct, fmtUsd } from "@/lib/format";
import type { VaultSummary } from "@/lib/types";
import { useNow } from "./ui";
import { Countdown } from "./motion";
import { epochInfo, vaultName } from "./vault-list";
import { IconArrow } from "./icons";

function featured(vs: VaultSummary[]) {
  const live = vs.filter((v) => !v.fired && v.cumulative);
  return [...(live.length ? live : vs)].sort((a, b) => b.totals.settlements - a.totals.settlements)[0];
}

const RACE_MS = 7000;

export function HeroRace() {
  const { data: ov } = useOverview();
  const v = ov ? featured(ov.vaults) : null;
  const { data: d } = useVaultDetail(v?.address ?? null);
  const now = useNow(1000);
  const wrap = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const narrow = w > 0 && w < 640;
  const K = narrow ? 14 : 30; // hurdles on screen

  // the last K settlements (epochs only), as gap to par in points of starting capital
  const race = useMemo(() => {
    const s = (d?.series ?? []).filter((p, i) => i === 0 || p.kind === "epoch");
    const pts = s.slice(-(K + 1));
    return pts.map((p) => ({ ts: p.ts, gap: p.depositorUsd - p.parUsd, miss: p.miss, vs: p.vsPar }));
  }, [d, K]);
  const N = race.length;

  // paid per miss, for the pop label (shortfallPaid in USD from the settle events)
  const paidByTs = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of d?.events ?? []) if (e.name === "Settled" && BigInt(String(e.args.shortfallPaid ?? "0")) > 0n) {
      m.set(e.ts, Number(BigInt(String(e.args.shortfallPaid))) / (d?.pool.wethIs0 ? 1e6 : 1e18) * (d?.pool.wethIs0 ? 1 : d?.pool.price ?? 0));
    }
    return m;
  }, [d]);

  // progress p in hurdle units, 0..N-1; plays once on first data, then steps when a new settle lands
  const [p, setP] = useState(0);
  const raf = useRef(0);
  const lastTs = useRef<number | null>(null);
  useEffect(() => {
    if (N < 2) return;
    const end = N - 1;
    const tip = race[end].ts;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = lastTs.current == null ? 0 : Math.max(0, end - 1);
    if (lastTs.current === tip) return;
    lastTs.current = tip;
    if (reduce) return setP(end);
    const dur = from === 0 ? RACE_MS : 1400;
    const t0 = performance.now();
    cancelAnimationFrame(raf.current);
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // ease-in-out: run up, run out
      setP(from + (end - from) * (from === 0 ? (k * 0.15 + e * 0.85) : e));
      if (k < 1) raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [N, race]);

  const H = narrow ? 250 : 340;
  const g = { l: narrow ? 14 : 24, r: narrow ? 62 : 120, t: 58, b: 36 };
  const iw = Math.max(1, w - g.l - g.r), ih = H - g.t - g.b;
  const gaps = race.map((r) => r.gap);
  const lo = Math.min(0, ...gaps), hi = Math.max(0.0001, ...gaps);
  const span = hi - lo || 0.001;
  const yLo = lo - span * 0.25, yHi = hi + span * 0.35;
  const X = (i: number) => g.l + (N > 1 ? (i / (N - 1)) * iw : 0);
  const Y = (v: number) => g.t + ((yHi - v) / (yHi - yLo)) * ih;
  const y0 = Y(0);
  const interp = (q: number) => {
    const i = Math.min(N - 1, Math.floor(q)), f = q - i;
    return i >= N - 1 ? gaps[N - 1] : gaps[i] + (gaps[i + 1] - gaps[i]) * f;
  };
  const postH = narrow ? 16 : 22;
  const jump = narrow ? 22 : 34;

  // runner: hops each hurdle (a cos arc peaking on the post); a miss is a stumble (low arc)
  const near = Math.round(p);
  const dd = p - near;
  const missHere = near >= 1 && race[near]?.miss;
  const lift = near >= 1 && near <= N - 1 && p < N - 1 + 1e-6 ? (missHere ? 0.35 : 1) * jump * Math.max(0, Math.cos(Math.PI * dd)) : 0;
  const rx = X(p), ry = N > 1 ? Y(interp(p)) - (p >= N - 1 - 1e-3 ? 0 : lift) : y0;

  const linePts: string[] = [];
  for (let i = 0; i <= Math.floor(p) && i < N; i++) linePts.push(`${X(i).toFixed(1)},${Y(gaps[i]).toFixed(1)}`);
  if (N > 1 && p % 1 > 0) linePts.push(`${X(p).toFixed(1)},${Y(interp(p)).toFixed(1)}`);
  const area = linePts.length > 1 ? `M${X(0)},${y0} L${linePts.join(" L")} L${X(Math.min(p, N - 1))},${y0} Z` : "";

  const passed = Math.max(0, Math.floor(p + 0.02));
  const cleared = race.slice(1, passed + 1).filter((r) => !r.miss).length;
  const knocked = race.slice(1, passed + 1).filter((r) => r.miss).length;
  const e = v ? epochInfo(v, now) : null;
  const done = p >= N - 1 - 1e-3;
  const curGap = N > 1 ? interp(Math.min(p, N - 1)) : 0;
  // the most recent knocked hurdle the runner has passed, for the "bond paid" pop
  const lastMiss = [...race.keys()].filter((i) => i >= 1 && i <= passed && race[i].miss).pop();
  const popAge = lastMiss != null ? p - lastMiss : 99;

  return (
    <section aria-labelledby="race-title" className="relative">
      <div className="mx-auto max-w-[880px] pb-6 pt-8 text-center sm:pt-12">
        <p className="rise mb-4 inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1 text-[12.5px] text-ink-2">
          <span className="bar-hatch h-[2px] w-4" />
          Uniswap v4 hook · live on Unichain Sepolia
        </p>
        <h1 id="race-title" className="rise text-balance text-[clamp(2.1rem,5vw,3.4rem)] font-medium leading-[1.03] tracking-[-0.04em]">
          Every hour, your curator jumps a hurdle. Miss it, and their bond pays you.
        </h1>
      </div>

      <div className="card relative overflow-hidden p-2 sm:p-3">
        <div className="flex flex-wrap items-start justify-between gap-3 px-3 pt-3 sm:px-4">
          <div>
            <div className="text-[12.5px] text-ink-2">{v ? `${vaultName(v)} · last ${N - 1} hourly settles, live` : "Loading the race…"}</div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className={`num text-[34px] font-medium leading-none tracking-[-0.04em] sm:text-[44px] ${curGap >= 0 ? "" : "text-bad"}`}>
                <span className="sr-only">{fmtSignedPct(curGap).replace("%", " pts")}</span>
                <span aria-hidden><NumberFlow value={+(curGap * 100).toFixed(2)} format={{ minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }} suffix=" pts" className="flow flow-dim" /></span>
              </span>
              <span className="text-[13px] text-ink-2">you vs par</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[12.5px]">
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-good-soft px-2.5 font-medium text-good">
              <NumberFlow value={cleared} /> cleared
            </span>
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-bad-soft px-2.5 font-medium text-bad">
              <NumberFlow value={knocked} /> paid by bond
            </span>
          </div>
        </div>

        <div ref={wrap} className="relative w-full" style={{ height: H }}>
          {w > 0 && N > 1 && (
            <svg width={w} height={H} role="img" aria-label={`Race of ${v ? vaultName(v) : "the vault"} against par: ${cleared} hurdles cleared, ${knocked} paid by the bond`} className="block">
              <defs>
                <clipPath id="above"><rect x={0} y={0} width={w} height={y0} /></clipPath>
                <clipPath id="below"><rect x={0} y={y0} width={w} height={H - y0} /></clipPath>
              </defs>
              {/* track = par */}
              <line x1={g.l} x2={w - g.r + 40} y1={y0} y2={y0} stroke="var(--bar)" strokeWidth={2} strokeDasharray="3 4" />
              <text x={g.l} y={y0 + 22} className="fill-ink-3 text-[11px]">par · a passive LP, computed by the pool</text>
              {/* the gap: above par good, below bad (flat tints) */}
              {area && <path d={area} fill="var(--good-soft)" clipPath="url(#above)" />}
              {area && <path d={area} fill="var(--bad-soft)" clipPath="url(#below)" />}
              {linePts.length > 1 && <polyline points={linePts.join(" ")} fill="none" stroke="var(--you)" strokeWidth={narrow ? 2.25 : 2.75} strokeLinejoin="round" strokeLinecap="round" />}
              {/* hurdles */}
              {race.map((r, i) => {
                if (i === 0) return null;
                const x = X(i);
                const state = p >= i ? (r.miss ? "down" : "clear") : "up";
                const col = state === "clear" ? "var(--good)" : state === "down" ? "var(--bad)" : "var(--ink-3)";
                return (
                  <g key={r.ts} style={{ transformBox: "view-box", transformOrigin: `${x}px ${y0}px`, transform: state === "down" ? "rotate(62deg)" : "none", transition: "transform 420ms cubic-bezier(0.23, 1, 0.32, 1)" }}>
                    <line x1={x} x2={x} y1={y0} y2={y0 - postH} stroke={col} strokeWidth={1.5} style={{ transition: "stroke 300ms ease" }} />
                    <line x1={x - (narrow ? 4 : 6)} x2={x + (narrow ? 4 : 6)} y1={y0 - postH} y2={y0 - postH} stroke={col} strokeWidth={3} strokeLinecap="round" style={{ transition: "stroke 300ms ease" }} />
                  </g>
                );
              })}
              {/* next hurdle: ghost post with the countdown */}
              {done && e && !v?.fired && (
                <g>
                  <line x1={X(N - 1) + (narrow ? 26 : 48)} x2={X(N - 1) + (narrow ? 26 : 48)} y1={y0} y2={y0 - postH} stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="2 3" />
                  <line x1={X(N - 1) + (narrow ? 20 : 41)} x2={X(N - 1) + (narrow ? 32 : 55)} y1={y0 - postH} y2={y0 - postH} stroke="var(--ink-3)" strokeWidth={3} strokeLinecap="round" strokeDasharray="2 3" />
                </g>
              )}
              {/* bond paid pop */}
              {lastMiss != null && popAge < 2.2 && (
                <text x={X(lastMiss)} y={y0 - postH - 14 - Math.min(1, popAge) * 10} textAnchor="middle" className="text-[12px] font-semibold" style={{ fill: "var(--bad)", opacity: Math.max(0, 1 - Math.max(0, popAge - 1.2)), paintOrder: "stroke", stroke: "var(--surface)", strokeWidth: 4 }}>
                  bond paid {paidByTs.get(race[lastMiss].ts) != null ? fmtUsd(paidByTs.get(race[lastMiss].ts)!) : ""}
                </text>
              )}
              {/* runner */}
              <circle className={done ? "ping" : undefined} cx={rx} cy={ry} r={7} fill="var(--you)" opacity={done ? 1 : 0} />
              <circle cx={rx} cy={ry} r={narrow ? 6 : 7} fill="var(--surface)" stroke="var(--you)" strokeWidth={3} />
            </svg>
          )}
          {(!w || N < 2) && <div className="skeleton absolute inset-3" aria-hidden />}
          {done && e && !v?.fired && (
            <div className="fade-in absolute right-3 top-2 text-right text-[12px] text-ink-2 sm:right-4">
              next hurdle in
              <div className="num text-[15px] font-medium text-ink">{e.due ? "now" : <Countdown sec={e.left} />}</div>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-3 pb-3 sm:px-4">
          <p className="max-w-[60ch] text-[13px] text-ink-2">
            Each post is one real <code className="font-mono text-[12px]">settle()</code> on Unichain Sepolia. Cleared: the curator beat par and earns carry. Knocked over: the bond paid depositors back to par.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href={v ? `/vaults/${v.address}` : "/vaults"} className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.97]">
              Open this vault <IconArrow size={16} />
            </Link>
            <Link href="/replay" className="inline-flex h-11 items-center rounded-full bg-bg-2 px-5 text-[15px] font-medium transition-[transform,background-color] duration-150 hover:bg-bg-3 active:scale-[0.97]">
              Watch a real week
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
