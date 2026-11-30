"use client";

import { useState } from "react";
import { useAccount, useConfig, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "@/lib/chain";
import { refreshWalletChain, trustWalletChain } from "@/lib/wallet-chain";

/** Prompts to switch when a connected wallet is on another network. */
export function NetworkBar() {
  const { chainId, isConnected } = useAccount();
  const config = useConfig();
  const { switchChain, isPending } = useSwitchChain();
  const [stuck, setStuck] = useState(false);
  if (!isConnected || chainId === CHAIN_ID) return null;
  const syncOrTrust = async () => {
    // The wallet may already be on the right network while the page missed the event: re-read it, else trust the user.
    const real = await refreshWalletChain(config);
    if (real !== CHAIN_ID) await trustWalletChain(config, CHAIN_ID);
  };
  return (
    <div role="alert" className="mx-auto flex max-w-[1240px] items-center gap-3 px-4 pb-2 sm:px-6">
      <div className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl bg-bad-soft px-4 py-3 text-[14px] text-ink">
        <span>{stuck ? "Your wallet did not answer. If it says Unichain Sepolia, tap the second button." : "Wrong network. Hurdle runs on Unichain Sepolia."}</span>
        <span className="flex shrink-0 gap-2">
          <button
            type="button"
            disabled={isPending}
            onClick={() => switchChain({ chainId: CHAIN_ID }, { onError: () => setStuck(true), onSuccess: () => setStuck(false) })}
            className="inline-flex min-h-11 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-bg disabled:opacity-60"
          >
            {isPending ? "Switching…" : "Switch network"}
          </button>
          <button
            type="button"
            onClick={() => void syncOrTrust().then(() => setStuck(false))}
            className="inline-flex min-h-11 items-center rounded-full bg-surface px-4 text-[13px] font-medium text-ink"
          >
            I already switched
          </button>
        </span>
      </div>
    </div>
  );
}
