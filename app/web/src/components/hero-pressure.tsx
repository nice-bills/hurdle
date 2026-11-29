"use client";

/**
 * The home hero's background, "Pressure field": a full-bleed Paper Shaders dither field whose weather is the vaults'
 * live state. Every curator beat par at the last settle → calm, slow and green. A miss, a freeze or a fire raises the
 * pressure: it speeds up, tightens and turns toward the miss colour. A fresh settle sends one pulse through it.
 * The race (hero-race.tsx) runs on top; its card is opaque, so the field never sits behind the track.
 */

import { Dithering } from "@paper-design/shaders-react";
import { animate, useMotionValue, useReducedMotion, useSpring } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useOverview } from "@/lib/hooks";
import type { VaultSummary } from "@/lib/types";
import { useTheme } from "./providers";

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

export type Weather = { label: string; tone: "good" | "ice" | "you"; beat: number; live: number };

export function PressureField({ children }: { children: (w: Weather) => ReactNode }) {
  const { data } = useOverview();
  const { mode } = useTheme();
  const reduce = useReducedMotion();
  const m = useMemo(() => (data ? mood(data.vaults) : null), [data]);
  const target = m?.pressure ?? 0;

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

  // The shader starts only after the first data is on screen and the browser is idle, so it never delays the page's
  // own requests. On a software renderer (SwiftShader, llvmpipe: no GPU) it draws one still frame instead of animating.
  const [gl, setGl] = useState<"off" | "soft" | "on">("off");
  const [size, setSize] = useState(3);
  const hasData = Boolean(data);
  useEffect(() => {
    if (!hasData) return;
    const start = () => {
      try {
        const c = document.createElement("canvas").getContext("webgl2");
        if (!c) return setGl("off");
        const info = c.getExtension("WEBGL_debug_renderer_info");
        const r = String(info ? c.getParameter(info.UNMASKED_RENDERER_WEBGL) : c.getParameter(c.RENDERER));
        setGl(/swiftshader|llvmpipe|software|softpipe/i.test(r) ? "soft" : "on");
        c.getExtension("WEBGL_lose_context")?.loseContext();
      } catch { setGl("off"); }
      setSize(innerWidth < 640 ? 2 : 3);
    };
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) { const id = ric(start, { timeout: 1500 }); return () => cancelIdleCallback(id); }
    const t = setTimeout(start, 300);
    return () => clearTimeout(t);
  }, [hasData]);
  const still = reduce || gl === "soft";

  const k = Math.max(0, Math.min(1.4, pv));
  const dark = mode === "dark";
  const calmC: RGB = dark ? [92, 214, 140] : [34, 150, 88];
  const stormC: RGB = dark ? [255, 128, 84] : [222, 88, 40];
  const front = rgba(mix(calmC, stormC, Math.min(1, k)), dark ? 0.72 : 0.55);
  const back = dark ? "#0f1012" : "#f6f6f7";

  const live = m?.live.length ?? 0;
  const weather: Weather = {
    label: target >= 0.6 ? "Storm" : target >= 0.2 ? "Pressure building" : "Calm",
    tone: target >= 0.6 ? "you" : target >= 0.2 ? "ice" : "good",
    beat: live - (m?.missed.length ?? 0),
    live,
  };

  return (
    <section aria-labelledby="race-title" className="relative isolate mt-2 overflow-hidden rounded-[32px] sm:mt-4" style={{ background: back }}>
      <div aria-hidden className="absolute inset-0 -z-10">
        {gl !== "off" && (
          <Dithering
            className="hero-field-canvas h-full w-full"
            colorBack={back}
            colorFront={front}
            shape="warp"
            type="8x8"
            size={size}
            speed={still ? 0 : 0.25 + k * 1.6}
            scale={1.15 - Math.min(1, k) * 0.45}
            rotation={k * 35}
            offsetX={off.x}
            offsetY={off.y}
            minPixelRatio={1}
            maxPixelCount={gl === "soft" ? 960 * 540 : 1600 * 900}
          />
        )}
      </div>
      {children(weather)}
    </section>
  );
}
