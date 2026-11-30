"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { useAccount, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "@/lib/chain";

const HOST = "hurdle-app.onrender.com";

/**
 * Phone helper. On a mobile browser with no injected wallet, MetaMask's deep link opens the app and never
 * returns, so we offer to reopen Hurdle inside MetaMask's in-app browser (window.ethereum exists there, no app
 * switching). Also prompts to add/switch to Unichain Sepolia when a wallet is on another network.
 */
export function WalletBanner() {
  const path = usePathname();
  const [mobileNoWallet, setMobileNoWallet] = useState(false);
  const { chainId, isConnected } = useAccount();
  const { switchChain, isPending } = useSwitchChain();

  useEffect(() => {
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    setMobileNoWallet(mobile && !(window as unknown as { ethereum?: unknown }).ethereum);
  }, []);

  if (isConnected && chainId !== CHAIN_ID) {
    return (
      <div role="alert" className="mx-auto flex max-w-[1240px] items-center gap-3 px-4 pb-2 sm:px-6">
        <div className="flex w-full items-center justify-between gap-3 rounded-2xl bg-bad-soft px-4 py-3 text-[14px] text-ink">
          <span>Wrong network. Hurdle runs on Unichain Sepolia.</span>
          <button
            type="button"
            disabled={isPending}
            onClick={() => switchChain({ chainId: CHAIN_ID })}
            className="shrink-0 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-bg disabled:opacity-60"
          >
            {isPending ? "Switching…" : "Switch network"}
          </button>
        </div>
      </div>
    );
  }

  if (!mobileNoWallet) return null;
  const search = typeof window !== "undefined" ? window.location.search : "";
  const href = `https://metamask.app.link/dapp/${HOST}${path === "/" ? "" : path}${search}`;
  return (
    <div className="mx-auto max-w-[1240px] px-4 pb-2 sm:px-6">
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-surface px-4 py-3 text-[14px] shadow-[var(--shadow)]">
        <span className="text-ink-2">
          <span className="font-medium text-ink">On a phone?</span> Open Hurdle inside MetaMask so connecting and signing stay in one app.
        </span>
        <a href={href} className="shrink-0 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-bg">
          Open in MetaMask
        </a>
      </div>
    </div>
  );
}
