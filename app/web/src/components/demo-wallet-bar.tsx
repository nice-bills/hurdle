"use client";

import { useEffect, useState } from "react";
import { useAccount, useBalance, useDisconnect } from "wagmi";
import { CHAIN_ID } from "@/lib/chain";
import { short } from "@/lib/format";
import { DEMO_WALLET_ID, demoKeyPersisted, exportDemoKey, resetDemoWallet } from "@/lib/demo-wallet";

const WORKER = process.env.NEXT_PUBLIC_WORKER_URL || "https://hurdle-worker.onrender.com";

type Drip = { s: "idle" | "sending" | "done" | "skipped" | "failed"; msg?: string };

/** Gas drip for the in-browser demo wallet: one tiny top-up per session when it has no ETH. */
function useDrip(address: string | undefined, enabled: boolean) {
  const bal = useBalance({ address: address as `0x${string}` | undefined, chainId: CHAIN_ID, query: { enabled, refetchInterval: 8000 } });
  const [drip, setDrip] = useState<Drip>({ s: "idle" });
  const [attempt, setAttempt] = useState(0);
  const zero = enabled && bal.isSuccess && bal.data.value === 0n;
  useEffect(() => {
    if (!zero || !address) return;
    let tried = false;
    try {
      tried = sessionStorage.getItem(`hurdle-drip-${address}`) === "1";
    } catch {}
    if (tried) return;
    try {
      sessionStorage.setItem(`hurdle-drip-${address}`, "1");
    } catch {}
    setDrip({ s: "sending" });
    fetch(`${WORKER}/drip`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ address }) })
      .then(async (r) => ({ r, j: await r.json().catch(() => ({})) }))
      .then(({ r, j }) => {
        if (r.ok && j.ok) {
          setDrip(j.skipped ? { s: "skipped" } : { s: "done", msg: `${j.amountEth} ETH` });
          bal.refetch();
          setTimeout(() => bal.refetch(), 3000);
        } else setDrip({ s: "failed", msg: j.error || "Gas drip failed" });
      })
      .catch(() => setDrip({ s: "failed", msg: "Could not reach the gas faucet" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zero, address, attempt]);
  const retry = () => {
    try {
      sessionStorage.removeItem(`hurdle-drip-${address}`);
    } catch {}
    setDrip({ s: "idle" });
    setAttempt((n) => n + 1);
  };
  return { drip, retry, noGas: zero };
}

/**
 * The demo wallet lives in the header: a small "Demo" chip next to the account button. Tapping it opens one row
 * (address, Export key, Reset) in the top layer. Nothing is shown on the page itself.
 */
export function DemoWalletMenu() {
  const { address, connector, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const demo = isConnected && connector?.id === DEMO_WALLET_ID;
  const { drip, retry, noGas } = useDrip(address, demo);
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  if (!demo || !address) return null;
  const persisted = demoKeyPersisted();
  const alert = !persisted || drip.s === "failed";
  const chip = "inline-flex h-9 items-center rounded-full bg-bg-2 px-3.5 text-[13px] font-medium text-ink transition-colors hover:bg-bg-3";
  const status = drip.s === "sending" ? "Getting gas…" : drip.s === "failed" ? drip.msg : drip.s === "done" ? `Gas received (${drip.msg})` : noGas ? "No gas yet" : null;
  return (
    <>
      <button type="button" popoverTarget="demo-menu" className="relative inline-flex h-11 items-center gap-1.5 rounded-full bg-surface px-3.5 text-[13px] font-medium text-ink-2 hover:text-ink">
        Demo
        {alert && <span className="h-2 w-2 rounded-full bg-bad" aria-label="needs attention" />}
      </button>
      <div
        id="demo-menu"
        popover="auto"
        className="fixed inset-auto right-4 top-[68px] m-0 w-[min(360px,calc(100vw-2rem))] rounded-2xl bg-surface p-3 text-[13.5px] text-ink shadow-[var(--shadow)]"
      >
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={address}>{short(address)}</span>
          <button className={chip} onClick={() => { setKey(key ? null : exportDemoKey()); setCopied(false); }}>{key ? "Hide key" : "Export key"}</button>
          <button
            className={chip}
            onClick={() => {
              if (!window.confirm("Reset the demo wallet? Its key is deleted from this browser. Export it first to keep it.")) return;
              disconnect();
              resetDemoWallet();
              setKey(null);
            }}
          >
            Reset
          </button>
        </div>
        {(status || !persisted) && (
          <p role="status" className={`mt-2 px-0.5 text-[12.5px] ${alert ? "text-bad" : "text-ink-2"}`}>
            {!persisted ? "Storage is blocked: this key is lost on reload. Export it." : status}
            {drip.s === "failed" && <button className="ml-2 font-medium text-ink underline" onClick={retry}>Retry</button>}
          </p>
        )}
        {key && (
          <div className="mt-2 flex items-center gap-2 rounded-xl bg-bg-2 px-3 py-2">
            <code className="min-w-0 flex-1 break-all font-mono text-[11.5px]">{key}</code>
            <button className={chip} onClick={() => navigator.clipboard?.writeText(key).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy"}</button>
          </div>
        )}
      </div>
    </>
  );
}
