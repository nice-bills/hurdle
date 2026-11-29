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

  // The 2D field (FieldStill) is drawn at once, on every device. The live WebGL shader is layered on top only on a real
  // GPU with full motion, starting after the first data is on screen and the browser is idle, so it never delays the
  // page's own requests. No WebGL, a software renderer (SwiftShader, llvmpipe) or reduced motion: the 2D field stays.
  const [gl, setGl] = useState<"off" | "soft" | "on">("off");
  const [size, setSize] = useState(3);
  const hasData = Boolean(data);
  useEffect(() => { setSize(innerWidth < 640 ? 2 : 3); }, []);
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
    };
    const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
    if (ric) { const id = ric(start, { timeout: 1500 }); return () => cancelIdleCallback(id); }
    const t = setTimeout(start, 300);
    return () => clearTimeout(t);
  }, [hasData]);

  const k = Math.max(0, Math.min(1.4, pv));
  const dark = mode === "dark";
  const calmC: RGB = dark ? [92, 214, 140] : [34, 150, 88];
  const stormC: RGB = dark ? [255, 128, 84] : [222, 88, 40];
  const front = rgba(mix(calmC, stormC, Math.min(1, k)), dark ? 0.72 : 0.55);
  const back = dark ? "#0f1012" : "#f6f6f7";
  const kStill = Math.round(Math.min(1, k) * 10) / 10; // the still field redraws on real mood changes, not spring frames
  const frontStill = rgba(mix(calmC, stormC, kStill), dark ? 0.72 : 0.55);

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
        <FieldStill front={frontStill} back={back} k={kStill} size={size} />
        {gl === "on" && !reduce && (
          <Dithering
            className="hero-field-canvas h-full w-full"
            colorBack={back}
            colorFront={front}
            shape="warp"
            type="8x8"
            size={size}
            speed={0.25 + k * 1.6}
            scale={1.15 - Math.min(1, k) * 0.45}
            rotation={k * 35}
            offsetX={off.x}
            offsetY={off.y}
            minPixelRatio={1}
            maxPixelCount={1600 * 900}
          />
        )}
      </div>
      {children(weather)}
    </section>
  );
}

/** Bayer 8x8 threshold matrix, 0..63. */
const BAYER8 = (() => {
  let m = [[0]];
  for (let n = 1; n < 8; n *= 2) {
    const next: number[][] = Array.from({ length: n * 2 }, () => Array(n * 2).fill(0));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const v = m[y][x] * 4;
      next[y][x] = v; next[y][x + n] = v + 2; next[y + n][x] = v + 3; next[y + n][x + n] = v + 1;
    }
    m = next;
  }
  return m;
})();

const parse = (c: string): [number, number, number, number] => {
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) { const p = m[1].split(",").map((x) => parseFloat(x)); return [p[0], p[1], p[2], p[3] ?? 1]; }
  const h = c.replace("#", "");
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
};

/**
 * The same ordered-dither warp field, drawn once with Canvas 2D at dither-cell resolution (no WebGL, no animation).
 * It is the base layer everywhere, so the band is never blank: phones without usable WebGL, software renderers and
 * reduced motion see this; on a GPU the live shader fades in over it. Redrawn only when size, theme or mood changes.
 */
function FieldStill({ front, back, k, size }: { front: string; back: string; k: number; size: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.round(e.contentRect.width), h: Math.round(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const kq = Math.round(k * 10) / 10; // redraw on real mood changes only, not every spring frame
  useEffect(() => {
    const c = ref.current;
    if (!c || !box.w || !box.h) return;
    const cell = size * 2; // CSS px per dither cell, close to the shader's look
    const W = Math.ceil(box.w / cell), H = Math.ceil(box.h / cell);
    c.width = W; c.height = H;
    const ctx = c.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(W, H);
    const [fr, fg, fb, fa] = parse(front), [br, bg, bb] = parse(back);
    const on = [br + (fr - br) * fa, bg + (fg - bg) * fa, bb + (fb - bb) * fa];
    const sc = (1.15 - kq * 0.45) * 7.5 / Math.max(W, H); // warp scale, tighter under pressure
    const rot = (kq * 35 * Math.PI) / 180, cr = Math.cos(rot), sr = Math.sin(rot);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const ux = (x - W / 2) * sc, uy = (y - H / 2) * sc;
      let px = ux * cr - uy * sr + 1.3, py = ux * sr + uy * cr - 0.7;
      // domain-warped sines: soft bands and blobs like the shader's "warp" shape
      for (let i = 1; i < 4; i++) {
        const nx = px + (0.6 / i) * Math.sin(i * 2.1 * py + 0.9 * i);
        const ny = py + (0.6 / i) * Math.cos(i * 1.7 * px + 1.3 * i);
        px = nx; py = ny;
      }
      const v = 0.5 + 0.5 * Math.sin(px * 2.2 + py * 1.4);
      const lit = v * v > (BAYER8[y & 7][x & 7] + 0.5) / 64;
      const o = (y * W + x) * 4, col = lit ? on : [br, bg, bb];
      img.data[o] = col[0]; img.data[o + 1] = col[1]; img.data[o + 2] = col[2]; img.data[o + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  }, [box, front, back, kq, size]);
  return <canvas ref={ref} className="absolute inset-0 h-full w-full" style={{ imageRendering: "pixelated" }} />;
}
