"use client";
import Link from "next/link";
import { TxStatus, useTxSlot } from "@/lib/tx";
const H = "0x8f3a5c2d9e1b4a7f6c0d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b" as const;
export default function P() {
  const [s, set] = useTxSlot();
  const start = () => {
    set({ phase: "simulating", label: "Swap" });
    setTimeout(() => set({ phase: "signing", label: "Swap" }), 1500);
    setTimeout(() => set({ phase: "pending", label: "Swap", hash: H }), 6000);
    setTimeout(() => set({ phase: "confirmed", label: "Swap", hash: H }), 9000);
  };
  return <div className="mx-auto max-w-[393px] p-4"><div className="card p-4"><button id="go" className="mb-3 h-12 w-full rounded-full bg-bg-2" onClick={start}>Start</button><Link id="away" href="/integrate">away</Link><TxStatus state={s} /></div></div>;
}
