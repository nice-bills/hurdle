"use client";

import { useAccount, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "@/lib/chain";

/** Prompts to switch when a connected wallet is on another network. */
export function NetworkBar() {
  const { chainId, isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();
  if (!isConnected || chainId === CHAIN_ID) return null;
  return (
    <div role="alert" className="mx-auto flex max-w-[1240px] items-center gap-3 px-4 pb-2 sm:px-6">
      <div className="flex w-full items-center justify-between gap-3 rounded-2xl bg-bad-soft px-4 py-3 text-[14px] text-ink">
        <span>Wrong network. Hurdle runs on Unichain Sepolia.</span>
        <button
          type="button"
          disabled={isPending}
          onClick={() => switchChain({ chainId: CHAIN_ID })}
          className="shrink-0 inline-flex min-h-11 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-bg disabled:opacity-60"
        >
          {isPending ? "Switching…" : "Switch network"}
        </button>
      </div>
    </div>
  );
}
