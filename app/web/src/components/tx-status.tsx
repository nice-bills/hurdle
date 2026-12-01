"use client";

/**
 * The transaction progress card used by every write flow (swap, deposit, withdraw, settle, mint, approve, create).
 *
 * A big status badge whose icon changes per phase (scan → wallet → block → check), wrapped in a turning ring while it
 * waits; a four-node stepper whose connector fills and flows toward the next node; a running clock so a long wallet
 * wait never looks frozen. Each step change pops the badge and the new node. Done: the badge turns green, the check
 * draws, two rings and a ray burst go out once. Failed: red, the badge and the node shake once.
 * Reduced motion keeps every state change (colour, icon, fill) and swaps the movement for an opacity pulse.
 * Visual only: the phases come from useTx in lib/tx.tsx.
 */

import { useEffect, useRef, useState } from "react";
import { IconExternal } from "@/components/icons";
import { txUrl } from "@/lib/chain";
import type { TxPhase, TxState } from "@/lib/tx";

const STEPS: { phase: TxPhase; t: string }[] = [
  { phase: "simulating", t: "Check" },
  { phase: "signing", t: "Sign" },
  { phase: "pending", t: "Onchain" },
  { phase: "confirmed", t: "Done" },
];
const SIGN_HINT_MS = 8000;

const svg = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round", "aria-hidden": true } as const;
const IconScan = () => (<svg {...svg}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.2-4.2" /></svg>);
const IconWallet = () => (<svg {...svg}><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H17v3" /><rect x="4" y="8" width="16" height="11" rx="2.5" /><circle cx="16" cy="13.5" r="1.2" fill="currentColor" stroke="none" /></svg>);
const IconBlock = () => (<svg {...svg}><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" /><path d="M4 7.5l8 4.5 8-4.5M12 12v9" /></svg>);
const IconX = () => (<svg {...svg} strokeWidth={2.6}><path d="M7 7l10 10M17 7L7 17" /></svg>);
const IconCheckDraw = ({ size = 22, w = 2.8 }: { size?: number; w?: number }) => (
  <svg {...svg} width={size} height={size} strokeWidth={w} className="check-draw"><path d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} /></svg>
);

function useElapsed(running: boolean, key: string) {
  const [s, setS] = useState(0);
  useEffect(() => {
    setS(0);
    if (!running) return;
    const t0 = Date.now();
    const id = setInterval(() => setS(Math.floor((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(id);
  }, [running, key]);
  return s;
}

/** The big badge: icon per phase, a turning ring while waiting, a celebration once on Done. */
function Badge({ phase, rejected }: { phase: TxPhase; rejected?: boolean }) {
  const waiting = phase === "simulating" || phase === "signing" || phase === "pending";
  const done = phase === "confirmed";
  const bad = phase === "failed" && !rejected;
  const fill = done ? "bg-good text-surface" : bad ? "bg-bad text-surface" : phase === "failed" ? "bg-ink/15 text-ink-2" : "bg-ink text-surface";
  return (
    <span className="relative grid h-14 w-14 shrink-0 place-items-center">
      {waiting && (
        <svg className="tx-orbit absolute inset-0" viewBox="0 0 56 56" aria-hidden>
          <circle cx="28" cy="28" r="26" fill="none" stroke="currentColor" strokeOpacity={0.12} strokeWidth={3} />
          <circle cx="28" cy="28" r="26" fill="none" stroke="currentColor" strokeWidth={3} strokeLinecap="round" strokeDasharray="38 126" />
        </svg>
      )}
      {done && (
        <>
          <span className="tx-ripple absolute inset-1 rounded-full bg-good" aria-hidden />
          <span className="tx-ripple tx-ripple-2 absolute inset-1 rounded-full bg-good" aria-hidden />
          {Array.from({ length: 8 }, (_, i) => (
            <span key={i} className="absolute left-1/2 top-1/2 h-0 w-0" style={{ transform: `rotate(${i * 45}deg)` }} aria-hidden>
              <span className="tx-ray absolute -left-[1.5px] h-2.5 w-[3px] rounded-full bg-good" />
            </span>
          ))}
        </>
      )}
      <span key={phase} className={`tx-badge-in relative grid h-11 w-11 place-items-center rounded-full ${fill} ${bad ? "tx-shake" : ""}`}>
        <span className={phase === "signing" ? "tx-bob" : phase === "pending" ? "tx-tumble" : ""}>
          {phase === "simulating" && <IconScan />}
          {phase === "signing" && <IconWallet />}
          {phase === "pending" && <IconBlock />}
          {done && <IconCheckDraw />}
          {phase === "failed" && <IconX />}
        </span>
      </span>
    </span>
  );
}

export function TxStatus({ state, className = "" }: { state: TxState; className?: string }) {
  // remember the last live step, so a failure can mark the step where it happened
  const lastAt = useRef(0);
  const liveAt = STEPS.findIndex((x) => x.phase === state.phase);
  if (liveAt >= 0) lastAt.current = liveAt;
  if (state.phase === "idle") lastAt.current = 0;

  const waiting = state.phase === "simulating" || state.phase === "signing" || state.phase === "pending";
  const elapsed = useElapsed(waiting, `${state.phase}${state.label}`);
  const slowSign = state.phase === "signing" && elapsed * 1000 >= SIGN_HINT_MS;

  if (state.phase === "idle") return null;
  const failed = state.phase === "failed";
  const rejected = failed && state.error?.rejected;
  const done = state.phase === "confirmed";
  const at = failed ? lastAt.current : liveAt;

  const title: Record<TxPhase, string> = {
    idle: "",
    simulating: "Checking the transaction",
    signing: slowSign ? "Waiting for your wallet…" : "Confirm in your wallet",
    pending: "Sent. Waiting for the block",
    confirmed: "Confirmed",
    failed: state.error?.title ?? "Failed",
  };
  const sub: Partial<Record<TxPhase, string>> = {
    simulating: "A dry run against the contract, before your wallet opens.",
    signing: slowSign ? "Open MetaMask if it didn't pop up, then approve there." : "Approve the request in MetaMask.",
    pending: "Unichain makes a block every second or so.",
    confirmed: "Done onchain. Balances refresh in a moment.",
  };
  const tone = done ? "bg-good-soft" : failed && !rejected ? "bg-bad-soft" : "bg-bg-2";
  const clock = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`;

  return (
    <div role="status" aria-live="polite" className={`tx-card-in rounded-[22px] p-4 text-[13.5px] transition-colors duration-500 ${tone} ${className}`}>
      <div className="flex items-center gap-3.5">
        <Badge phase={state.phase} rejected={rejected} />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-2">
            {state.label && <span className="truncate text-[12px] font-medium uppercase tracking-[0.06em] text-ink-3">{state.label}</span>}
            {waiting && <span className="num shrink-0 text-[12px] tabular-nums text-ink-3" aria-hidden>{clock}</span>}
          </div>
          <div key={`${state.phase}${slowSign}`} className="tx-title-in text-[16.5px] font-semibold leading-snug tracking-[-0.01em]">{title[state.phase]}</div>
          {(sub[state.phase] || (failed && state.error?.detail)) && (
            <p key={`s${state.phase}${slowSign}`} className={`tx-title-in mt-0.5 text-[12.5px] leading-snug ${slowSign ? "font-medium text-ink" : "text-ink-2"}`}>
              {failed ? state.error?.detail : sub[state.phase]}
            </p>
          )}
        </div>
      </div>

      {!rejected && (
        <ol className="relative mt-4 grid grid-cols-4" aria-label="Progress">
          {STEPS.map((x, k) => {
            const isDone = done || k < at;
            const active = !done && !failed && k === at;
            const bad = failed && k === at;
            // connector from this node to the next: full when this step is behind us, flowing when it is the active one
            const link = k < 3 ? (isDone && (done || k + 1 <= at) ? 1 : active ? 0.5 : 0) : null;
            return (
              <li key={x.phase} className="relative flex flex-col items-center" aria-current={active ? "step" : undefined}>
                {link != null && (
                  <span className="absolute left-1/2 top-[11px] h-[5px] w-full -translate-y-1/2 overflow-hidden rounded-full bg-ink/10" aria-hidden>
                    <span
                      className={`absolute inset-0 origin-left rounded-full transition-[transform,background-color] duration-[600ms] ease-[var(--ease-out)] ${done ? "bg-good" : "bg-ink"}`}
                      style={{ transform: `scaleX(${link})`, transitionDelay: done ? `${k * 90}ms` : "0ms" }}
                    />
                    {active && <span className="tx-flow absolute inset-0" />}
                  </span>
                )}
                <span
                  key={`${x.phase}${isDone}${active}${bad}`}
                  className={`relative z-[1] grid h-[22px] w-[22px] place-items-center rounded-full text-[11px] font-semibold transition-colors duration-300 ${
                    bad ? "tx-shake bg-bad text-surface" : done ? "tx-node-in bg-good text-surface" : isDone ? "tx-node-in bg-ink text-surface" : active ? "tx-node-in bg-ink text-surface" : "bg-surface text-ink-3 ring-1 ring-ink/15"
                  }`}
                >
                  {active && <span className="tx-halo absolute -inset-[5px] rounded-full bg-ink/25" aria-hidden />}
                  {isDone ? <IconCheckDraw size={13} w={3.4} /> : bad ? <svg {...svg} width={12} height={12} strokeWidth={3.4}><path d="M7 7l10 10M17 7L7 17" /></svg> : <span className="relative">{k + 1}</span>}
                </span>
                <span className={`mt-1.5 text-[11.5px] transition-colors duration-300 ${bad ? "font-semibold text-bad" : active ? "font-semibold text-ink" : isDone ? (done ? "font-medium text-good" : "text-ink-2") : "text-ink-3"}`}>
                  {x.t}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {failed && state.retry && (
        <button
          type="button"
          onClick={state.retry}
          className="tx-title-in mt-3.5 flex h-10 w-full items-center justify-center rounded-full bg-ink text-[14px] font-medium text-surface transition-transform duration-150 active:scale-[0.97]"
        >
          Try again
        </button>
      )}

      {state.hash && (
        <a
          href={txUrl(state.hash)}
          target="_blank"
          rel="noreferrer"
          className="tx-title-in mt-3.5 flex h-9 items-center justify-between gap-2 rounded-full bg-surface/80 px-3.5 text-[12.5px] font-medium text-ink-2 hover:text-ink"
        >
          <span>View on explorer</span>
          <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-ink-3">
            {state.hash.slice(0, 6)}…{state.hash.slice(-4)}
            <IconExternal size={12} />
          </span>
        </a>
      )}
    </div>
  );
}
