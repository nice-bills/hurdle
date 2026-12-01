"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, connectorsForWallets, darkTheme, lightTheme, type Theme } from "@rainbow-me/rainbowkit";
import {
  braveWallet,
  coinbaseWallet,
  injectedWallet,
  rabbyWallet,
  rainbowWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { metaMaskHurdle as metaMaskWallet } from "@/lib/metamask-wallet";
import { demoWallet } from "@/lib/demo-wallet-rk";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { WagmiProvider, createConfig, http } from "wagmi";
import { UnitProvider } from "@/lib/unit";
import { unichainSepolia } from "@/lib/chain";
import { bindWagmiConfig, hardenWalletConnect } from "@/lib/wallet-chain";

const wcId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "";

const isMobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
// The demo wallet signs in the page (no app switch). It leads the list on a phone and trails it on desktop.
const demoGroup = { groupName: "Testnet, no app switching", wallets: [demoWallet] };

// Without a WalletConnect project id only injected (browser-extension) wallets are offered; they need no relay.
const realGroups = wcId
  ? [
      // RainbowKit builds one WalletConnect provider per WC wallet; they share one session store and a sibling that
      // never connected can overwrite the active session on its next save. On a phone keep a single WC wallet.
      { groupName: "Popular", wallets: isMobile ? [metaMaskWallet, rabbyWallet, coinbaseWallet, walletConnectWallet] : [metaMaskWallet, rabbyWallet, rainbowWallet, coinbaseWallet, walletConnectWallet] },
      { groupName: "Other", wallets: [injectedWallet, braveWallet] },
    ]
  : [{ groupName: "Browser wallets", wallets: [injectedWallet, rabbyWallet, braveWallet] }];

const connectors = connectorsForWallets(
  isMobile ? [demoGroup, ...realGroups] : [...realGroups, demoGroup],
  {
    appName: "Hurdle",
    appDescription: "Curators that beat par or pay. A Uniswap v4 hook and vault on Unichain Sepolia.",
    appUrl: "https://hurdle-app.onrender.com",
    appIcon: "https://hurdle-app.onrender.com/icon.svg",
    projectId: wcId || "hurdle-injected-only",
  },
).map(hardenWalletConnect);

export const wagmiConfig = createConfig({
  chains: [unichainSepolia],
  connectors,
  transports: { [unichainSepolia.id]: http(unichainSepolia.rpcUrls.default.http[0], { batch: true }) },
  ssr: true,
});

bindWagmiConfig(wagmiConfig);

type Mode = "light" | "dark";
const ThemeCtx = createContext<{ mode: Mode; toggle: () => void }>({ mode: "light", toggle: () => {} });
export const useTheme = () => useContext(ThemeCtx);

function readMode(): Mode {
  if (typeof document === "undefined") return "light";
  const t = document.documentElement.dataset.theme;
  if (t === "dark" || t === "light") return t;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function rkTheme(mode: Mode): Theme {
  const base = mode === "dark" ? darkTheme : lightTheme;
  const t = base({ accentColor: "var(--ink)", accentColorForeground: "var(--bg)", borderRadius: "large", overlayBlur: "small" });
  return {
    ...t,
    fonts: { body: "var(--font-host), system-ui, sans-serif" },
    colors: {
      ...t.colors,
      modalBackground: "var(--surface)",
      modalBorder: "var(--line)",
      modalText: "var(--ink)",
      modalTextSecondary: "var(--ink-2)",
      connectButtonBackground: "var(--surface)",
      connectButtonInnerBackground: "var(--bg-2)",
      connectButtonText: "var(--ink)",
      generalBorder: "var(--line)",
    },
    shadows: { ...t.shadows, connectButton: "none" },
  };
}

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 5_000, refetchOnWindowFocus: false, retry: 2 } } }));
  const [mode, setMode] = useState<Mode>("light");
  useEffect(() => {
    setMode(readMode());
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setMode(readMode());
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  const theme = useMemo(
    () => ({
      mode,
      toggle: () => {
        const next: Mode = readMode() === "dark" ? "light" : "dark";
        document.documentElement.dataset.theme = next;
        try {
          localStorage.setItem("hurdle-theme", next);
        } catch {}
        setMode(next);
      },
    }),
    [mode],
  );
  return (
    <ThemeCtx.Provider value={theme}>
      <WagmiProvider config={wagmiConfig}>
        <QueryClientProvider client={qc}>
          <RainbowKitProvider theme={rkTheme(mode)} modalSize="compact" initialChain={unichainSepolia}>
            <UnitProvider>{children}</UnitProvider>
          </RainbowKitProvider>
        </QueryClientProvider>
      </WagmiProvider>
    </ThemeCtx.Provider>
  );
}
