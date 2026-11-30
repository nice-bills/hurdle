"use client";

import { useEffect, useState } from "react";
import { useAccount, useBalance, useDisconnect } from "wagmi";
import { CHAIN_ID } from "@/lib/chain";
import { DEMO_WALLET_ID, demoKeyPersisted, exportDemoKey, resetDemoWallet } from "@/lib/demo-wallet";

const WORKER = process.env.NEXT_PUBLIC_WORKER_URL || "https://hurdle-worker.onrender.com";

type Drip = { s: "idle" | "sending" | "done" | "skipped" | "failed"; msg?: string };

/** Shown only while the in-browser demo wallet is connected: testnet label, auto gas drip, export key, reset. */
export function DemoWalletBar() {
  const { address, connector, isConnected } = useAccount();
  const { disconnect } = useDisconnect();
  const demo = isConnected && connector?.id === DEMO_WALLET_ID;
  const bal = useBalance({ address, chainId: CHAIN_ID, query: { enabled: demo, refetchInterval: 8000 } });
  const [drip, setDrip] = useState<Drip>({ s: "idle" });
  const [key, setKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);

  const zero = demo && bal.isSuccess && bal.data.value === 0n;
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
          setDrip(j.skipped ? { s: "skipped" } : { s: "done", msg: `${j.amountEth} ETH sent` });
          bal.refetch();
          setTimeout(() => bal.refetch(), 3000);
        } else setDrip({ s: "failed", msg: j.error || "Gas drip failed" });
      })
      .catch(() => setDrip({ s: "failed", msg: "Could not reach the gas faucet" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zero, address, attempt]);

  if (!demo) return null;
  const retry = () => {
    try {
      sessionStorage.removeItem(`hurdle-drip-${address}`);
    } catch {}
    setDrip({ s: "idle" });
    setAttempt((n) => n + 1);
  };
  const status =
    drip.s === "sending"
      ? "Getting a little testnet ETH for gas…"
      : drip.s === "done"
        ? `Gas received (${drip.msg}).`
        : drip.s === "failed"
          ? drip.msg
          : bal.isSuccess && bal.data.value === 0n
            ? "No ETH for gas yet."
            : null;
  const chip = "inline-flex min-h-11 items-center rounded-full bg-bg-2 px-4 text-[13px] font-medium text-ink";

  return (
    <div className="mx-auto max-w-[1240px] px-4 pb-2 sm:px-6">
      <div className="rounded-2xl bg-surface px-4 py-3 text-[13.5px] shadow-[var(--shadow)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="font-medium text-ink">Demo wallet</span>
          <span className="text-ink-2">Testnet throwaway, kept in this browser. Never send real funds here.</span>
          <span className="ml-auto flex items-center gap-2">
            {drip.s === "failed" && <button className={chip} onClick={retry}>Retry gas</button>}
            <button className={chip} onClick={() => { setKey(key ? null : exportDemoKey()); setCopied(false); }}>{key ? "Hide key" : "Export key"}</button>
            <button
              className={chip}
              onClick={() => {
                if (!window.confirm("Reset the demo wallet? Its key is deleted from this browser. Export it first if you want to keep it.")) return;
                disconnect();
                resetDemoWallet();
                setKey(null);
                setDrip({ s: "idle" });
              }}
            >
              Reset
            </button>
          </span>
        </div>
        {status && <p className="mt-1.5 text-ink-2" role="status">{status}</p>}
        {!demoKeyPersisted() && (
          <p className="mt-1.5 text-bad" role="status">
            This browser blocks storage (private mode?). The key is kept only until you close or reload this page. Export it now if you need it.
          </p>
        )}
        <p className="mt-1.5 text-[12.5px] text-ink-3">Browsers, Safari especially, can erase site storage after about 7 days without a visit, so export the key if you want to keep this wallet.</p>
        {key && (
          <div className="mt-2 flex items-center gap-2 rounded-xl bg-bg-2 px-3 py-2">
            <code className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-ink">{key}</code>
            <button
              className={chip}
              onClick={() => navigator.clipboard?.writeText(key).then(() => setCopied(true)).catch(() => {})}
            >
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
