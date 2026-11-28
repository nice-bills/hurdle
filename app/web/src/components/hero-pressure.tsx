"use client";

/**
 * Hero direction B, "Pressure field": a full-bleed Paper Shaders dither field whose weather is the vaults' live state.
 * Every curator beat par at the last settle → the field is calm, slow and green. A miss, a freeze or a fire raises the
 * pressure: it speeds up, tightens and turns toward the miss colour. A fresh settle sends one pulse through it.
 * `?mood=calm|storm` forces a state for previews.
 */

import Link from "next/link";
import NumberFlow from "@number-flow/react";
import { Dithering } from "@paper-design/shaders-react";
import { animate, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useOverview } from "@/lib/hooks";
import { fmtSignedPct } from "@/lib/format";
import type { VaultSummary } from "@/lib/types";
import { useTheme } from "./providers";
import { IconArrow } from "./icons";
import { vaultName } from "./vault-list";

type RGB = [number, number, number];
const mix = (a: RGB, b: RGB, k: number): RGB => a.map((x, i) => Math.round(x + (b[i] - x) * k)) as RGB;
const rgba = (c: RGB, a: number) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`;

function mood(vs: VaultSummary[]) {
  const live = vs.filter((v) => !v.fired);
  const missed = live.filter((v) => v.lastSettle && v.lastSettle.vsPar < 0);
  const frozen = live.filter((v) => v.status === "FROZEN");
  const fired = vs.filter((v) => v.fired);
  const p = live.length ? (missed.length + frozen.length * 0.6) / live.length : 0;
  return { pressure: Math.min(1, p + (fired.length ? 0.12 : 0)), live, missed, frozen, fired };
}

export function HeroPressure() {
  const { data } = useOverview();
  const sp = useSearchParams();
  const forced = sp.get("mood");
  const { mode } = useTheme();
  const reduce = useReducedMotion();
  const m = useMemo(() => (data ? mood(data.vaults) : null), [data]);
  const target = forced === "storm" ? 1 : forced === "calm" ? 0 : m?.pressure ?? 0;

  // pressure eases toward its target; a new settle adds a short pulse on top
  const pressure = useSpring(0, { stiffness: 30, damping: 14 });
  const pulse = useMotionValue(0);
  const [pv, setPv] = useState(0);
  useEffect(() => { pressure.set(target); }, [target, pressure]);
  useEffect(() => {
    const u1 = pressure.on("change", () => setPv(pressure.get() + pulse.get()));
    const u2 = pulse.on("change", () => setPv(pressure.get() + pulse.get()));
    return () => { u1(); u2(); };
  }, [pressure, pulse]);
  const lastSettle = useMemo(() => Math.max(0, ...(data?.vaults ?? []).map((v) => v.lastSettle?.ts ?? 0)), [data]);
  const seenSettle = useRef(0);
  useEffect(() => {
    if (!lastSettle) return;
    if (seenSettle.current && lastSettle > seenSettle.current && !reduce) {
      animate(pulse, [0, 0.8, 0], { duration: 2.2, ease: [0.23, 1, 0.32, 1] });
    }
    seenSettle.current = lastSettle;
  }, [lastSettle, pulse, reduce]);
  // preview: storm mode also pulses every few seconds so the reaction is visible
  useEffect(() => {
    if (forced !== "storm" || reduce) return;
    const id = setInterval(() => animate(pulse, [0, 0.6, 0], { duration: 2, ease: [0.23, 1, 0.32, 1] }), 4200);
    return () => clearInterval(id);
  }, [forced, pulse, reduce]);

  // the field leans toward the pointer (desktop)
  const ox = useSpring(0, { stiffness: 50, damping: 16 }), oy = useSpring(0, { stiffness: 50, damping: 16 });
  const [off, setOff] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (reduce || !matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    const mv = (e: PointerEvent) => { ox.set((e.clientX / innerWidth - 0.5) * 0.25); oy.set((e.clientY / innerHeight - 0.5) * 0.2); };
    const a = ox.on("change", (x) => setOff((o) => ({ ...o, x }))), b = oy.on("change", (y) => setOff((o) => ({ ...o, y })));
    addEventListener("pointermove", mv, { passive: true });
    return () => { removeEventListener("pointermove", mv); a(); b(); };
  }, [reduce, ox, oy]);

  const [gl, setGl] = useState(true);
  useEffect(() => { try { setGl(Boolean(document.createElement("canvas").getContext("webgl2"))); } catch { setGl(false); } }, []);

  const k = Math.max(0, Math.min(1.4, pv));
  const dark = mode === "dark";
  const calmC: RGB = dark ? [92, 214, 140] : [34, 150, 88];
  const stormC: RGB = dark ? [255, 128, 84] : [222, 88, 40];
  const front = rgba(mix(calmC, stormC, Math.min(1, k)), dark ? 0.9 : 0.78);
  const back = dark ? "#0f1012" : "#f6f6f7";

  const live = m?.live ?? [];
  const beat = live.length - (m?.missed.length ?? 0);
  const label = target >= 0.6 ? "Storm" : target >= 0.2 ? "Pressure building" : "Calm";
  const hero = useMemo(() => [...live].sort((a, b) => b.totals.settlements - a.totals.settlements)[0], [live]);
  const g = hero?.cumulative ? hero.cumulative.depositorUsd - hero.cumulative.parUsd : null;

  return (
    <section aria-labelledby="pressure-title" className="relative mt-4 overflow-hidden rounded-[32px] sm:mt-6" style={{ background: back }}>
      <div aria-hidden className="absolute inset-0">
        {gl && (
          <Dithering
            className="hero-field-canvas h-full w-full"
            colorBack={back}
            colorFront={front}
            shape="warp"
            type="4x4"
            size={narrowSize()}
            speed={reduce ? 0 : 0.25 + k * 1.6}
            scale={1.15 - Math.min(1, k) * 0.45}
            rotation={k * 35}
            offsetX={off.x}
            offsetY={off.y}
            minPixelRatio={1}
            maxPixelCount={1920 * 1080}
          />
        )}
      </div>
      {/* reading panel: the text sits on the surface, the field shows around it */}
      <div className="relative grid min-h-[560px] content-between gap-8 p-4 sm:min-h-[600px] sm:p-8">
        <div className="max-w-[640px] rounded-[26px] bg-surface/90 p-5 backdrop-blur-sm sm:p-7">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full bg-bg-2 px-3 py-1 text-[12.5px] text-ink-2">
            <span className={`h-2 w-2 rounded-full ${target >= 0.6 ? "bg-you" : target >= 0.2 ? "bg-ice" : "bg-good"}`} />
            The field is the pool&apos;s weather · {label}
          </p>
          <h1 id="pressure-title" className="text-balance text-[clamp(2.1rem,4.6vw,3.3rem)] font-medium leading-[1.03] tracking-[-0.04em]">
            Your curator must beat par every hour, or their bond pays you.
          </h1>
          <p className="mt-4 max-w-[52ch] text-[15.5px] leading-relaxed text-ink-2">
            Calm when every curator beats par. It churns on a miss, a freeze or a fire, and pulses each time someone settles an hour on Unichain Sepolia.
          </p>
          <div className="mt-6 flex flex-wrap gap-2.5">
            <Link href="/vaults" className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-6 text-[15px] font-medium text-bg transition-[transform,opacity] duration-150 hover:opacity-90 active:scale-[0.97]">
              Open a vault <IconArrow size={16} />
            </Link>
            <Link href="/replay" className="inline-flex h-12 items-center rounded-full bg-bg-2 px-6 text-[15px] font-medium transition-[transform,background-color] duration-150 hover:bg-bg-3 active:scale-[0.97]">
              Watch a real week
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="rounded-[22px] bg-surface/90 px-4 py-3 backdrop-blur-sm">
            <div className="text-[12px] text-ink-2">{hero ? `${vaultName(hero)} depositors vs par` : "Depositors vs par"}</div>
            <div className="num text-[30px] font-medium leading-tight tracking-[-0.035em]">
              {g != null ? (
                <>
                  <span className="sr-only">{fmtSignedPct(g).replace("%", " pts")}</span>
                  <span aria-hidden><NumberFlow value={+(g * 100).toFixed(2)} format={{ minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: "exceptZero" }} suffix=" pts" className="flow flow-dim" /></span>
                </>
              ) : "–"}
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <span className="inline-flex h-8 items-center rounded-full bg-surface/90 px-3 text-[12.5px] font-medium backdrop-blur-sm">
              <span className="mr-1.5 h-2 w-2 rounded-full bg-good" />{beat} of {live.length} beat par last hour
            </span>
            {(m?.frozen.length ?? 0) > 0 && <span className="inline-flex h-8 items-center rounded-full bg-surface/90 px-3 text-[12.5px] font-medium text-ice backdrop-blur-sm">{m!.frozen.length} frozen</span>}
            {(m?.fired.length ?? 0) > 0 && <span className="inline-flex h-8 items-center rounded-full bg-surface/90 px-3 text-[12.5px] font-medium text-bad backdrop-blur-sm">{m!.fired.length} fired, parked at par</span>}
          </div>
        </div>
      </div>
    </section>
  );
}

function narrowSize() {
  if (typeof window === "undefined") return 3;
  return innerWidth < 640 ? 2.5 : 3.5;
}
