"use client";

/**
 * Motion kit (see design/mockups/v2/MOTION.md). Libraries from the webdev.teknium.io catalog:
 *  - Ticker / Flow (own, below)              numbers count up on first view; changed digits swap with a crossfade
 *  - Paper Shaders (@paper-design/shaders-react)  the hero's live pressure field (hero-pressure.tsx)
 *  - Rough Notation (rough-notation)         one hand-drawn underline / box, drawn once
 *  - Motion (motion)                          sliding nav indicators, tx step changes, replay callouts
 *  - AutoAnimate (@formkit/auto-animate)      new settle / keeper rows slide in (used at the list)
 * Everything respects prefers-reduced-motion and animates transform / opacity only.
 */

import { fmtDuration } from "@/lib/format";
import { MotionConfig, useReducedMotion } from "motion/react";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { annotate } from "rough-notation";

export function MotionRoot({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

/** true once the element has been at least partly on screen (never flips back). Returns a callback ref, so it follows
 *  the element even when a skeleton is swapped for the real thing. */
export function useSeen<T extends Element>(margin = "0px 0px -8% 0px") {
  const [el, setEl] = useState<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!el || seen) return;
    if (typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen, margin]);
  return [setEl as (node: T | null) => void, seen, el] as const;
}

const NUM_RE = /^([^\d]*?)(\d[\d,]*)(?:\.(\d+))?([\s\S]*)$/;

type Part = { t: string; dim?: boolean };

/** One character slot. When its character changes, the new one rises in and the old one fades up and out on top of
 *  it: transform + opacity only, no clipping masks (iOS Safari drew NumberFlow's masked digit columns garbled). */
function Slot({ ch, dim }: { ch: string; dim?: boolean }) {
  const [st, setSt] = useState({ cur: ch, prev: "", k: 0 });
  if (st.cur !== ch) setSt({ cur: ch, prev: st.cur, k: st.k + 1 });
  return (
    <span className={`relative inline-block ${dim ? "text-ink-3" : ""}`}>
      {st.k > 0 && <span key={`o${st.k}`} className="tick-out absolute inset-0 text-center">{st.prev}</span>}
      <span key={`n${st.k}`} className={`inline-block ${st.k > 0 ? "tick-in" : ""}`}>{st.cur}</span>
    </span>
  );
}

/**
 * Text whose changed characters swap with a short rise and crossfade (unchanged characters stay still). `still` shows
 * plain text, for values that change every frame (a count-up, the race gap): those move by themselves.
 */
export function Ticker({ parts, still = false, className = "" }: { parts: Part[]; still?: boolean; className?: string }) {
  const text = parts.map((x) => x.t).join("");
  let i = 0;
  return (
    <span className={`relative inline-block whitespace-nowrap ${className}`}>
      <span className="sr-only">{text}</span>
      <span aria-hidden="true">
        {parts.map((x) => [...x.t].map((c) => {
          const ch = c === " " ? "\u00a0" : c;
          const k = i++;
          return still ? <span key={k} className={x.dim ? "text-ink-3" : undefined}>{ch}</span> : <Slot key={k} ch={ch} dim={x.dim} />;
        }))}
      </span>
    </span>
  );
}

/** Split a formatted number into its parts; `dim` greys the decimals and unit, like <Num>. */
function numParts(prefix: string, int: string, frac: string, suffix: string, dim: boolean): Part[] {
  return [{ t: prefix + int }, { t: frac ? "." + frac : "", dim }, { t: suffix, dim }].filter((x) => x.t);
}

/**
 * A formatted number ("$6.90", "+1.57 pts", "2.41%") that counts up from 0 the first time it scrolls into view, then
 * swaps changed digits with a short crossfade. The text is parsed back from the app's own formatters, so what is shown
 * never differs from the static string; screen readers and tests read that string from a visually hidden copy.
 */
export function Flow({ value, dim = false, countUp = true, className = "" }: { value: string; dim?: boolean; countUp?: boolean; className?: string }) {
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const reduce = useReducedMotion();
  const m = value.match(NUM_RE);
  const n = m ? Number(m[2].replace(/,/g, "") + (m[3] ? "." + m[3] : "")) : NaN;
  // count-up: 0 → n once, 750 ms ease-out, shown as plain text while it runs
  const [k, setK] = useState(countUp && !reduce ? 0 : 1);
  useEffect(() => {
    if (!seen || k >= 1) return;
    if (reduce) return setK(1);
    const t0 = performance.now();
    let raf = 0;
    const step = (t: number) => {
      const q = Math.min(1, (t - t0) / 750);
      setK(1 - Math.pow(1 - q, 3));
      if (q < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [seen, reduce]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!m || !Number.isFinite(n)) return <span className={className}>{value}</span>;
  const [, prefix, int, frac = "", suffix] = m;
  const running = k < 1;
  let parts = numParts(prefix, int, frac, suffix, dim);
  if (running) {
    const x = (n * k).toLocaleString("en-US", { minimumFractionDigits: frac.length, maximumFractionDigits: frac.length, useGrouping: int.includes(",") });
    const [xi, xf = ""] = x.split(".");
    parts = numParts(prefix, xi, xf, suffix, dim);
  }
  return (
    <span ref={ref} className={`inline-block ${className}`}>
      <Ticker parts={parts} still={running} />
    </span>
  );
}

type AnnotateType = "underline" | "box" | "circle" | "highlight";
/** Rough Notation: one hand-drawn mark, drawn once when `show` turns true (and on view). */
export function Annotate({ children, type = "underline", color = "var(--bar)", show = true, delay = 0, padding = 2, className = "" }: {
  children: ReactNode; type?: AnnotateType; color?: string; show?: boolean; delay?: number; padding?: number; className?: string;
}) {
  const [ref, seen, el] = useSeen<HTMLSpanElement>();
  const reduce = useReducedMotion();
  useEffect(() => {
    if (!el || !seen || !show) return;
    const resolved = color.startsWith("var(") ? getComputedStyle(el).getPropertyValue(color.slice(4, -1)).trim() || "currentColor" : color;
    const a = annotate(el, { type, color: resolved, strokeWidth: type === "underline" ? 2.5 : 2, padding, iterations: 1, animate: !reduce, animationDuration: 700, multiline: true });
    const t = setTimeout(() => a.show(), delay);
    return () => { clearTimeout(t); a.remove(); };
  }, [seen, show, type, color, delay, padding, reduce, el]);
  return <span ref={ref} className={className}>{children}</span>;
}

/** Words that rise in one after another (CSS animation, off the main thread). `from` offsets the stagger index. */
export function WordsIn({ text, from = 0, step = 40, base = 0 }: { text: string; from?: number; step?: number; base?: number }) {
  const words = text.split(" ").filter(Boolean);
  return (
    <>
      {words.map((w, i) => (
        <Fragment key={i}>
          <span className="word-in" style={{ animationDelay: `${base + (from + i) * step}ms` }}>{w}</span>
          {i < words.length - 1 ? " " : null}
        </Fragment>
      ))}
    </>
  );
}

/** Epoch countdown in fmtDuration's shape ("59m 07s"); each digit swaps with a short crossfade as the seconds tick. */
export function Countdown({ sec, className = "" }: { sec: number; className?: string }) {
  const s = Math.max(0, Math.floor(sec));
  return <Ticker parts={[{ t: fmtDuration(s) }]} className={`num ${className}`} />;
}
