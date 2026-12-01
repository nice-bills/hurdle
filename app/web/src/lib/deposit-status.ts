import { DEPOSIT_WINDOW } from "./chain";
import { bondToUsd } from "./math";
import { fmtDuration, fmtUsd } from "./format";
import type { VaultSummary } from "./types";
import { depositBlockers } from "./deposit-rules";

export type DepositStatus = {
  /** true when a deposit would revert right now */
  blocked: boolean;
  tone: "info" | "warn";
  /** one line, shown at the top of the Deposit tab (also before a wallet is connected) */
  text: string;
  /** set when the window is the only thing in the way: a short label for the disabled button ("Opens in 49m") */
  opensIn?: string;
};

/**
 * Why a deposit is impossible right now, in one line; null when deposits are open and nothing is in the way.
 * Mirrors HurdleVault.deposit: window (the first DEPOSIT_WINDOW seconds of an epoch, or an overdue epoch that the
 * deposit settles first), no first deposit yet, DeficitOutstanding, and the bond floor. A fired vault skips the deficit and bond-floor gates but must be parked (NotParked).
 */
export function depositStatus(v: VaultSummary, now: number, price: number): DepositStatus | null {
  const end = v.epochStart + v.epochSeconds;
  const due = v.epochStart > 0 && now >= end;
  const blockers = depositBlockers(v, now, DEPOSIT_WINDOW);
  const windowOpen = !blockers.includes("window");
  const toNext = Math.max(0, end - now);
  const opens = due ? "now" : `in ${fmtDuration(toNext)}`;

  // one short line, only when something blocks the deposit
  if (blockers.includes("empty")) return { blocked: true, tone: "info", text: "Opens after the curator's first deposit." };

  if (v.fired) {
    // A fired vault takes deposits only while parked (NotParked otherwise); the deficit and capacity gates are skipped.
    if (blockers.includes("notParked")) return { blocked: true, tone: "warn", text: "Closed until this fired vault finishes parking. Anyone can finish it on the Settle tab." };
    return windowOpen ? null : { blocked: true, tone: "info", text: `Deposits open ${opens}.`, opensIn: `Opens ${opens}` };
  }

  const out: string[] = [];
  if (blockers.includes("window")) out.push(`Deposits open ${opens}.`);
  if (blockers.includes("frozen")) out.push("Paused until the curator tops up the bond.");
  if (blockers.includes("deficit")) {
    const d = BigInt(v.deficit);
    out.push(`Paused until the curator repays a ${fmtUsd(bondToUsd(d, price))} bond payout.`);
  }
  const windowOnly = out.length === 1 && blockers.includes("window");
  return out.length ? { blocked: true, tone: windowOnly ? "info" : "warn", text: out.join(" "), opensIn: windowOnly ? `Opens ${opens}` : undefined } : null;
}
