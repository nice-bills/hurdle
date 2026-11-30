"use client";

/**
 * The transaction progress card used by every write flow (swap, deposit, withdraw, settle, mint, approve, create).
 * Four steps: Check → Sign → Onchain → Done. The active step's bar fills part-way and a light sweep loops over it;
 * finished steps get a check that pops in; a failed step turns red and shakes once; Done draws a check with one ring.
 * During a long Sign wait a plain hint appears after 8 s. Transform + opacity only; reduced motion: no loops.
 * Visual only: the phases come from useTx in lib/tx.tsx.
 */

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { IconAlert, IconExternal } from "@/components/icons";
import { txUrl } from "@/lib/chain";
import type { TxPhase, TxState } from "@/lib/tx";

const STEPS: { phase: TxPhase; t: string }[] = [
  { phase: "simulating", t: "Check" },
  { phase: "signing", t: "Sign" },
  { phase: "pending", t: "Onchain" },
  { phase: "confirmed", t: "Done" },
];
const EASE = [0.23, 1, 0.32, 1] as const;
const SIGN_HINT_MS = 8000;

function Check({ size = 11, className = "" }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`check-draw ${className}`}>
      <path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} />
    </svg>
  );
}

/** Header icon: a ring that turns while waiting, a green disc with a drawn check when done, an alert when it fails. */
function PhaseIcon({ phase, rejected }: { phase: TxPhase; rejected?: boolean }) {
  return (
    <span className="relative grid h-[18px] w-[18px] shrink-0 place-items-center">
      {(phase === "simulating" || phase === "signing" || phase === "pending") && (
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink/15 border-t-ink" aria-hidden />
      )}
      {phase === "confirmed" && (
        <>
          <span className="tx-ring absolute inset-0 rounded-full bg-good" aria-hidden />
          <span className="tx-pop grid h-[18px] w-[18px] place-items-center rounded-full bg-good text-surface">
            <Check size={12} />
          </span>
        </>
      )}
      {phase === "failed" && !rejected && <IconAlert size={16} className="tx-pop text-bad" />}
    </span>
  );
}

export function TxStatus({ state, className = "" }: { state: TxState; className?: string }) {
  const reduce = useReducedMotion();
  // remember the last live step, so a failure can mark the step where it happened
  const lastAt = useRef(0);
  const liveAt = STEPS.findIndex((x) => x.phase === state.phase);
  if (liveAt >= 0) lastAt.current = liveAt;
  if (state.phase === "idle") lastAt.current = 0;

  // the Sign hint: only after a real wait in the wallet
  const [slowSign, setSlowSign] = useState(false);
  useEffect(() => {
    setSlowSign(false);
    if (state.phase !== "signing") return;
    const t = setTimeout(() => setSlowSign(true), SIGN_HINT_MS);
    return () => clearTimeout(t);
  }, [state.phase, state.label]);

  if (state.phase === "idle") return null;
  const failed = state.phase === "failed";
  const rejected = failed && state.error?.rejected;
  const done = state.phase === "confirmed";
  const at = failed ? lastAt.current : liveAt;

  const text: Record<TxPhase, string> = {
    idle: "",
    simulating: "Checking against the contract…",
    signing: slowSign ? "Waiting for your wallet…" : "Confirm in your wallet",
    pending: "Sent. Waiting for the block…",
    confirmed: "Confirmed",
    failed: state.error?.title ?? "Failed",
  };
  const tone = done ? "bg-good-soft" : failed && !rejected ? "bg-bad-soft" : "bg-bg-2";

  return (
    <div role="status" aria-live="polite" className={`fade-in rounded-2xl px-3.5 py-3 text-[13.5px] transition-colors duration-300 ${tone} ${className}`}>
      <div className="flex min-h-[20px] items-center gap-2">
        <PhaseIcon key={state.phase} phase={state.phase} rejected={rejected} />
        <span className="relative min-w-0 flex-1">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={`${state.phase}${slowSign}`}
              className="block truncate font-semibold"
              initial={reduce ? { opacity: 0 } : { opacity: 0, transform: "translateY(6px)" }}
              animate={{ opacity: 1, transform: "translateY(0px)" }}
              exit={reduce ? { opacity: 0 } : { opacity: 0, transform: "translateY(-6px)" }}
              transition={{ duration: 0.22, ease: EASE }}
            >
              {state.label ? `${state.label}: ` : ""}
              {text[state.phase]}
            </motion.span>
          </AnimatePresence>
        </span>
      </div>

      {!rejected && (
        <ol className="mt-3 grid grid-cols-4 gap-1.5" aria-label="Progress">
          {STEPS.map((x, k) => {
            const isDone = done || k < at;
            const active = !done && !failed && k === at;
            const bad = failed && k === at;
            const fill = isDone || bad ? 1 : active ? 0.42 : 0;
            return (
              <li key={x.phase} className="min-w-0" aria-current={active ? "step" : undefined}>
                <span className={`relative block h-1.5 overflow-hidden rounded-full bg-ink/10 ${bad ? "tx-shake" : ""}`}>
                  <span
                    className={`absolute inset-0 origin-left rounded-full transition-[transform,background-color] duration-700 ease-[var(--ease-out)] ${
                      done ? "bg-good" : bad ? "bg-bad" : "bg-ink"
                    }`}
                    style={{ transform: `scaleX(${fill})`, transitionDelay: done ? `${k * 70}ms` : "0ms" }}
                  />
                  {active && !reduce && <span className="tx-sweep absolute inset-y-0 left-0 w-1/2 rounded-full" aria-hidden />}
                </span>
                <span
                  className={`mt-1.5 flex items-center gap-1 truncate text-[11px] transition-colors duration-300 ${
                    bad ? "font-medium text-bad" : active ? "font-medium text-ink" : isDone ? (done ? "text-good" : "text-ink-2") : "text-ink-3"
                  }`}
                >
                  {isDone && <Check key={done ? "d" : "c"} className="tx-pop shrink-0" />}
                  {active && <span className={`h-1.5 w-1.5 shrink-0 rounded-full bg-ink ${reduce ? "" : "ping-soft"}`} aria-hidden />}
                  {bad && <span className="shrink-0 text-[10px] leading-none" aria-hidden>✕</span>}
                  <span className="truncate">{x.t}</span>
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {state.phase === "signing" && slowSign && (
        <p className="fade-in mt-2.5 text-[12.5px] leading-snug text-ink-2">
          Open MetaMask if it didn&apos;t pop up, then approve there.
        </p>
      )}

      {state.hash && (
        <a
          href={txUrl(state.hash)}
          target="_blank"
          rel="noreferrer"
          className="fade-in mt-2.5 flex items-center gap-1.5 text-[12.5px] text-ink-2 hover:text-ink"
        >
          <span>View on explorer</span>
          <span className="font-mono text-[12px] text-ink-3">
            {state.hash.slice(0, 6)}…{state.hash.slice(-4)}
          </span>
          <IconExternal size={12} />
        </a>
      )}

      {failed && state.error && <p className="mt-2 text-ink-2">{state.error.detail}</p>}
    </div>
  );
}
