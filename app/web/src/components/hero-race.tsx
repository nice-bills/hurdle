"use client";

/**
 * Home hero, "The Race": the featured vault's real settlements drawn as a hurdle race.
 * Par is the track; every hourly settle is a hurdle. The runner (depositors vs par) hops each one:
 * a beat clears it (post lights green), a miss knocks it over (post falls, "bond paid" pops) and the
 * bond lifts the runner back to par. Then it waits at the next hurdle with a live countdown.
 * It runs on top of the live pressure field (hero-pressure.tsx).
 * Data: /api/overview (pick the vault) + /api/vaults/<addr> (series of Settled events).
 */

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useOverview, useVaultDetail } from "@/lib/hooks";
import { fmtSignedPct, fmtUsd } from "@/lib/format";
import type { VaultSummary } from "@/lib/types";
import { useNow } from "./ui";
import { Countdown, Ticker } from "./motion";
import { epochInfo, vaultName } from "./vault-list";
import { IconArrow } from "./icons";
import { PressureField } from "./hero-pressure";

function featured(vs: VaultSummary[]) {
  const live = vs.filter((v) => !v.fired && v.cumulative);
  return [...(live.length ? live : vs)].sort((a, b) => b.totals.settlements - a.totals.settlements)[0];
}

const RACE_MS = 7000;

/** "+0.43 pts" with the decimals and unit greyed, like <Num>. */
function gapParts(g: number) {
  const [i, rest = ""] = fmtSignedPct(g).replace("%", " pts").split(".");
  return [{ t: i }, { t: rest ? "." + rest : "", dim: true }].filter((x) => x.t);
}

/** `embedded`: just the race card (no headline, no explainer), for the Replay page. */
export function HeroRace({ embedded = false }: { embedded?: boolean }) {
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
  // Waits for the first width measurement: K depends on it, and a K change mid-race used to cancel the run and leave the
  // runner frozen at the start ("0 cleared · 0 paid by bond" on phones, where data often arrives before the measure).
  const race = useMemo(() => {
    if (!w) return [];
    const s = (d?.series ?? []).filter((p, i) => i === 0 || p.kind === "epoch");
    const pts = s.slice(-(K + 1));
    return pts.map((p) => ({ ts: p.ts, gap: p.depositorUsd - p.parUsd, miss: p.miss, vs: p.vsPar }));
  }, [d, K, w]);
  const N = race.length;
  // never leave the race waiting silently: after 6 s without a settle history, say so and point to the vault
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (N > 1) return setSlow(false);
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [N]);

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
    const end = N - 0.5; // land half a step past the last hurdle
    const tip = race[N - 1].ts;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const from = lastTs.current == null ? 0 : Math.max(0, end - 1);
    // same tip, new window (rotation, resize): the run is over or was cut short, so land at the end, never stay mid-way
    if (lastTs.current === tip) return setP(end);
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

  const H = narrow ? 230 : 300;
  const g = { l: narrow ? 10 : 24, r: narrow ? 34 : 70, t: 24, b: 44 };
  const iw = Math.max(1, w - g.l - g.r);
  const y0 = H - g.b; // the track: par
  const X = (q: number) => g.l + (N > 1 ? (q / N) * iw : 0); // room for the next hurdle at q = N
  const postH = narrow ? 26 : 38;
  const maxJump = H - g.b - g.t - 8;
  const gaps = race.map((r) => r.gap);
  const interp = (q: number) => {
    const i = Math.min(N - 1, Math.floor(q)), f = q - i;
    return i >= N - 1 ? gaps[N - 1] : gaps[i] + (gaps[i + 1] - gaps[i]) * f;
  };
  // jump height over hurdle i comes from that hour's result: a beat clears the bar by its excess over par,
  // a miss comes up short and takes the bar down
  const beatMax = Math.max(1e-9, ...race.slice(1).map((r) => Math.max(0, r.vs)));
  const jumpH = (i: number) => {
    const r = race[i];
    if (!r || i === 0) return 0;
    if (r.miss) return postH * 0.55;
    return Math.min(maxJump, postH * 1.25 + (maxJump - postH * 1.25) * Math.sqrt(Math.max(0, r.vs) / beatMax));
  };
  // runner height at progress q: an arc between the midpoints around hurdle round(q)
  const height = (q: number) => {
    const i = Math.round(q), dd = q - i;
    if (i < 1 || i > N - 1) return 0;
    return jumpH(i) * Math.max(0, 1 - 4 * dd * dd); // a parabola, like a real jump
  };
  const runEnd = N - 1 + 0.5; // after the last hurdle the runner lands half a step on
  const rx = X(p), ry = y0 - height(p);

  // trail: the runner's path so far, sampled
  const trail: string[] = [];
  if (N > 1) for (let q = 0.5; q <= p + 1e-6; q += 0.04) trail.push(`${X(q).toFixed(1)},${(y0 - height(q)).toFixed(1)}`);
  if (N > 1 && p > 0.5) trail.push(`${rx.toFixed(1)},${ry.toFixed(1)}`);
  void runEnd;

  const passed = Math.max(0, Math.floor(p + 0.02));
  const cleared = race.slice(1, passed + 1).filter((r) => !r.miss).length;
  const knocked = race.slice(1, passed + 1).filter((r) => r.miss).length;
  const e = v ? epochInfo(v, now) : null;
  const done = p >= N - 0.5 - 1e-3;
  const curGap = N > 1 ? interp(Math.min(p, N - 1)) : 0;
  const lastMiss = [...race.keys()].filter((i) => i >= 1 && i <= passed && race[i].miss).pop();
  const popAge = lastMiss != null ? p - lastMiss : 99;
  const lastBeat = [...race.keys()].filter((i) => i >= 1 && i <= passed && !race[i].miss).pop();
  const beatAge = lastBeat != null ? p - lastBeat : 99;

  return (
    <PressureField>
      {(wx) => (
      <div className={embedded ? "p-2 sm:p-4" : "p-3 sm:p-8"}>
      {/* phones: no panel, the field shows around and between the lines; each line gets its own tight scrim.
          wider screens: one frosted reading panel */}
      {!embedded && (
      <div className="mx-auto max-w-[820px] px-1 pb-14 pt-12 sm:mb-6 sm:rounded-[26px] sm:bg-surface/85 sm:px-10 sm:py-8 sm:text-center sm:backdrop-blur-md">
        <p className="rise mb-4 inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1 text-[12.5px] text-ink-2 sm:bg-bg-2">
          <span className={`h-2 w-2 rounded-full ${wx.tone === "you" ? "bg-you" : wx.tone === "ice" ? "bg-ice" : "bg-good"}`} />
          Pool weather: {wx.label}{wx.live ? ` · ${wx.beat} of ${wx.live} beat par last hour` : ""}
        </p>
        <h1 id="race-title" className="rise text-balance text-[clamp(2rem,5vw,3.4rem)] font-medium leading-[1.22] tracking-[-0.04em] sm:leading-[1.03]">
          <span className="rounded-[10px] bg-surface/92 box-decoration-clone px-2 py-0.5 sm:rounded-none sm:bg-transparent sm:p-0">Every hour, your curator jumps a hurdle. Miss it, and their bond pays you.</span>
        </h1>
      </div>
      )}

      <div className="card relative overflow-hidden p-2 sm:p-3">
        <div className="flex flex-wrap items-start justify-between gap-3 px-3 pt-3 sm:px-4">
          <div>
            <div className="text-[12.5px] text-ink-2">{v && N > 1 ? `${vaultName(v)} · last ${N - 1} hourly settles, live` : slow ? "The race is slow to load" : v ? `${vaultName(v)} · loading its hourly settles…` : "Loading the race…"}</div>
            <div className="mt-0.5 flex items-baseline gap-2">
              <span className={`num text-[34px] font-medium leading-none tracking-[-0.04em] sm:text-[44px] ${curGap >= 0 ? "" : "text-bad"}`}>
                {N < 2 ? <span className="text-ink-3">– pts</span> : <>
                <span className="sr-only">{fmtSignedPct(curGap).replace("%", " pts")}</span>
                <span aria-hidden><Ticker still parts={gapParts(curGap)} /></span>
                </>}
              </span>
              <span className="text-[13px] text-ink-2">you vs par</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-[12.5px]">
            {N > 1 && <>
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-good-soft px-2.5 font-medium text-good">
              <Ticker parts={[{ t: String(cleared) }]} /> cleared
            </span>
            <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-bad-soft px-2.5 font-medium text-bad">
              <Ticker parts={[{ t: String(knocked) }]} /> paid by bond
            </span>
            </>}
            {e && !v?.fired && (
              <span className="inline-flex h-7 items-center gap-1.5 rounded-full bg-bg-2 px-2.5 font-medium text-ink">
                next hurdle {e.due ? "now" : <>in <Countdown sec={e.left} /></>}
              </span>
            )}
          </div>
        </div>

        <div ref={wrap} className="relative w-full" style={{ height: H }}>
          {w > 0 && N > 1 && (
            <svg width={w} height={H} role="img" aria-label={`Race of ${v ? vaultName(v) : "the vault"} against par: ${cleared} hurdles cleared, ${knocked} paid by the bond`} className="block">
              {/* track = par */}
              <line x1={g.l} x2={w - g.l} y1={y0} y2={y0} stroke="var(--bar)" strokeWidth={2.5} strokeDasharray="4 4" />
              <text x={g.l} y={y0 + 26} className="fill-ink-3 text-[11px]">the track is par: a passive LP, computed by the pool</text>
              {/* the runner's path */}
              {trail.length > 1 && <polyline points={trail.join(" ")} fill="none" stroke="var(--you)" strokeWidth={narrow ? 2 : 2.5} strokeLinejoin="round" strokeLinecap="round" opacity={0.9} />}
              {/* hurdles */}
              {race.map((r, i) => {
                if (i === 0) return null;
                const x = X(i);
                const state = p >= i ? (r.miss ? "down" : "clear") : "up";
                const col = state === "clear" ? "var(--good)" : state === "down" ? "var(--bad)" : "var(--ink-3)";
                const hw = narrow ? 5 : 8;
                return (
                  <g key={r.ts} style={{ transformBox: "view-box", transformOrigin: `${x}px ${y0}px`, transform: state === "down" ? "rotate(68deg)" : "none", transition: "transform 460ms cubic-bezier(0.23, 1, 0.32, 1)" }}>
                    <line x1={x - hw} x2={x - hw} y1={y0} y2={y0 - postH} stroke={col} strokeWidth={1.5} style={{ transition: "stroke 300ms ease" }} />
                    <line x1={x + hw} x2={x + hw} y1={y0} y2={y0 - postH} stroke={col} strokeWidth={1.5} style={{ transition: "stroke 300ms ease" }} />
                    <line x1={x - hw - 2} x2={x + hw + 2} y1={y0 - postH} y2={y0 - postH} stroke={col} strokeWidth={4} strokeLinecap="round" style={{ transition: "stroke 300ms ease" }} />
                  </g>
                );
              })}
              {/* next hurdle: dashed, waiting for the next settle */}
              {done && e && !v?.fired && (() => {
                const x = X(N), hw = narrow ? 5 : 8;
                return (
                  <g className="ping-soft">
                    <line x1={x - hw} x2={x - hw} y1={y0} y2={y0 - postH} stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="3 3" />
                    <line x1={x + hw} x2={x + hw} y1={y0} y2={y0 - postH} stroke="var(--ink-3)" strokeWidth={1.5} strokeDasharray="3 3" />
                    <line x1={x - hw - 2} x2={x + hw + 2} y1={y0 - postH} y2={y0 - postH} stroke="var(--ink-3)" strokeWidth={4} strokeLinecap="round" strokeDasharray="3 4" />
                  </g>
                );
              })()}
              {/* pops: carry on a clean beat, bond paid on a miss */}
              {lastMiss != null && popAge < 2 && (
                <text x={X(lastMiss)} y={y0 - postH - 12 - Math.min(1, popAge) * 14} textAnchor="middle" className="text-[12.5px] font-semibold" style={{ fill: "var(--bad)", opacity: Math.max(0, 1 - Math.max(0, popAge - 1.1) / 0.9), paintOrder: "stroke", stroke: "var(--surface)", strokeWidth: 4 }}>
                  bond paid{paidByTs.get(race[lastMiss].ts) != null ? ` ${fmtUsd(paidByTs.get(race[lastMiss].ts)!)}` : ""}
                </text>
              )}
              {lastBeat != null && beatAge < 0.9 && !done && (
                <text x={X(lastBeat)} y={y0 - jumpH(lastBeat) - 12 - beatAge * 10} textAnchor="middle" className="num text-[11.5px] font-semibold" style={{ fill: "var(--good)", opacity: Math.max(0, 1 - beatAge / 0.9), paintOrder: "stroke", stroke: "var(--surface)", strokeWidth: 4 }}>
                  +{(race[lastBeat].vs * 1e4).toFixed(1)} bp
                </text>
              )}
              {/* runner */}
              <circle className={done ? "ping" : undefined} cx={rx} cy={ry} r={7} fill="var(--you)" opacity={done ? 1 : 0} />
              <circle cx={rx} cy={ry} r={narrow ? 6 : 7} fill="var(--surface)" stroke="var(--you)" strokeWidth={3} />
            </svg>
          )}
          {w > 0 && N < 2 && (
            // waiting for the settle history: the empty track and its hurdles, runner at the start, no skeleton
            <svg width={w} height={H} role="img" aria-label={slow ? "Settle history is slow to load" : "Loading the settle history"} className="block">
              <line x1={g.l} x2={w - g.l} y1={y0} y2={y0} stroke="var(--bar)" strokeWidth={2.5} strokeDasharray="4 4" />
              <text x={g.l} y={y0 + 26} className="fill-ink-3 text-[11px]">{slow ? (narrow ? "slow to load: open the vault" : "settle history is slow right now: open the vault for live numbers") : "the track is par: a passive LP, computed by the pool"}</text>
              {Array.from({ length: K }, (_, j) => {
                const x = g.l + ((j + 1) / (K + 1)) * iw, hw = narrow ? 5 : 8;
                return (
                  <g key={j} stroke="var(--ink-3)" opacity={0.5}>
                    <line x1={x - hw} x2={x - hw} y1={y0} y2={y0 - postH} strokeWidth={1.5} />
                    <line x1={x + hw} x2={x + hw} y1={y0} y2={y0 - postH} strokeWidth={1.5} />
                    <line x1={x - hw - 2} x2={x + hw + 2} y1={y0 - postH} y2={y0 - postH} strokeWidth={4} strokeLinecap="round" />
                  </g>
                );
              })}
              <circle className="ping-soft" cx={g.l + 4} cy={y0} r={narrow ? 6 : 7} fill="var(--surface)" stroke="var(--you)" strokeWidth={3} />
            </svg>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-3 pb-3 sm:px-4">
          <p className={`max-w-[60ch] text-[13px] text-ink-2 ${embedded ? "sr-only" : ""}`}>
            Each post is one real <code className="font-mono text-[12px]">settle()</code> on Unichain Sepolia. Cleared: the curator beat par and earns carry. Knocked over: the bond paid depositors back to par.
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href={v ? `/vaults/${v.address}` : "/vaults"} className="inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-[15px] font-medium text-bg transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.97]">
              Open this vault <IconArrow size={16} />
            </Link>
            {!embedded && <Link href="/replay" className="inline-flex h-11 items-center rounded-full bg-bg-2 px-5 text-[15px] font-medium transition-[transform,background-color] duration-150 hover:bg-bg-3 active:scale-[0.97]">
              Watch a real week
            </Link>}
          </div>
        </div>
      </div>
      </div>
      )}
    </PressureField>
  );
}
