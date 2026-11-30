"use client";

import { useState } from "react";
import { useAccount, useConfig, useSwitchChain } from "wagmi";
import { CHAIN_ID } from "@/lib/chain";
import { metaMaskBrowserLink, refreshWalletChain } from "@/lib/wallet-chain";

/** Prompts to switch when a connected wallet is on another network. */
export function NetworkBar() {
  const { chainId, isConnected, connector } = useAccount();
  const config = useConfig();
  const { switchChain, isPending } = useSwitchChain();
  const [stuck, setStuck] = useState(false);
  const [checked, setChecked] = useState<number | null | undefined>(undefined);
  if (!isConnected || chainId === CHAIN_ID) return null;
  const check = async () => {
    // Only re-read what the wallet reports. Never assume it switched.
    setChecked((await refreshWalletChain(config)) ?? null);
  };
  const isMetaMask = connector?.id === "metaMaskSDK" || connector?.id === "io.metamask";
  const needHelp = stuck || checked !== undefined;
  return (
    <div role="alert" className="mx-auto max-w-[1240px] px-4 pb-2 sm:px-6">
      <div className="rounded-2xl bg-bad-soft px-4 py-3 text-[14px] text-ink">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span>Wrong network. Hurdle runs on Unichain Sepolia (chain {CHAIN_ID}).</span>
          <span className="flex shrink-0 gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={() => switchChain({ chainId: CHAIN_ID }, { onError: () => setStuck(true), onSuccess: () => setStuck(false) })}
              className="inline-flex min-h-11 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-bg disabled:opacity-60"
            >
              {isPending ? "Switching…" : "Switch network"}
            </button>
            <button type="button" onClick={() => void check()} className="inline-flex min-h-11 items-center rounded-full bg-surface px-4 text-[13px] font-medium text-ink">
              Check again
            </button>
          </span>
        </div>
        {needHelp && (
          <div className="mt-3 border-t border-ink/10 pt-3 text-[13.5px] text-ink-2">
            {checked !== undefined && (
              <p className="mb-1.5 font-medium text-ink">
                {checked === CHAIN_ID ? "Your wallet is on Unichain Sepolia now." : checked ? `Your wallet still reports network ${checked}.` : "Could not read your wallet's network."}
              </p>
            )}
            <ol className="list-decimal space-y-1 pl-5">
              <li>Open {isMetaMask ? "MetaMask" : "your wallet"} and tap the network selector at the top.</li>
              <li>Pick Unichain Sepolia{isMetaMask ? " (add it if missing: RPC https://sepolia.unichain.org, chain id 1301, symbol ETH)" : ""}.</li>
              <li>Return here and tap Check again.</li>
            </ol>
            {isMetaMask && (
              <p className="mt-2">
                Still stuck?{" "}
                <a className="font-medium text-ink underline" href={metaMaskBrowserLink()}>
                  Open Hurdle inside the MetaMask browser
                </a>
                , where switching works directly.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
