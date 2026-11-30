"use client";

import type { Wallet } from "@rainbow-me/rainbowkit";
import { metaMaskWallet, walletConnectWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConnector } from "wagmi";
import { metaMask } from "wagmi/connectors";
import { numberToHex } from "viem";
import { unichainSepolia } from "./chain";

const log = (msg: string, data?: unknown) => {
  try {
    console.info(`[hurdle:sdk] ${msg}`, data ?? "");
  } catch {}
};
const debugOn = () => {
  try {
    return localStorage.getItem("hurdle-debug") === "1" || sessionStorage.getItem("hurdle-debug") === "1";
  } catch {
    return false;
  }
};
let patchedDebug = false;
/** With ?debug=1, forward the SDK's own console.debug lines (relay connect/disconnect, deeplink, message sent) to the remote logger. */
function forwardSdkDebug() {
  if (patchedDebug || !debugOn()) return;
  patchedDebug = true;
  const orig = console.debug.bind(console);
  console.debug = (...a: unknown[]) => {
    try {
      const t = a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ");
      if (/sdk|relay|channel|deeplink|socket|RemoteConnection|CommunicationLayer|Unknown response|ready|connect/i.test(t)) console.info("[hurdle:sdk:debug]", t.slice(0, 400));
    } catch {}
    orig(...a);
  };
}

type Opts = Parameters<typeof metaMaskWallet>[0];

/**
 * RainbowKit's MetaMask wallet, except on a phone browser (no injected provider): there the SDK connector asks MetaMask
 * to add/switch to Unichain Sepolia as part of the connect deep link (`connectWith`), so the user approves the connection and
 * the network in ONE app switch. A separate switch request after connecting never surfaced a prompt in MetaMask iOS.
 */
export const metaMaskHurdle = (opts: Opts): Wallet => {
  const base = metaMaskWallet(opts);
  const w = typeof window === "undefined" ? undefined : (window as unknown as { ethereum?: { isMetaMask?: boolean } });
  const mobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (!mobile || w?.ethereum?.isMetaMask) return base;
  const md = opts.walletConnectParameters?.metadata;
  return {
    ...base,
    createConnector: (walletDetails) =>
      createConnector((config) => {
        forwardSdkDebug();
        const c = metaMask({
          dappMetadata: { connector: "rainbowkit", name: md?.name, iconUrl: md?.icons?.[0], url: md?.url },
          headless: true,
          checkInstallationImmediately: false,
          enableAnalytics: false,
          // Open the deep link from the tap itself, and say which URL (scheme + host only) went out.
          openDeeplink: (url: string) => {
            log("openDeeplink", { scheme: url.split(":")[0], host: url.split("/")[2], len: url.length });
            window.location.href = url;
          },
          logging: debugOn() ? { sdk: true } : undefined,
          connectWith: {
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: numberToHex(unichainSepolia.id),
                chainName: unichainSepolia.name,
                nativeCurrency: unichainSepolia.nativeCurrency,
                rpcUrls: [...unichainSepolia.rpcUrls.default.http],
                blockExplorerUrls: [unichainSepolia.blockExplorers.default.url],
              },
            ],
          },
        } as never)(config);
        // Provider-level trail for the next iPhone test: where does an eth_sendTransaction stop?
        void c.getProvider?.().then((p: any) => {
          for (const ev of ["display_uri", "connect", "disconnect", "chainChanged", "accountsChanged", "message"]) p?.on?.(ev, (x: unknown) => log(`provider ${ev}`, typeof x === "string" ? x.split("?")[0].slice(0, 80) : x));
        }).catch(() => {});
        return {
          ...c,
          ...walletDetails,
          // If only the add/switch-network step fails or is rejected, the account is still connected: finish a plain connect
          // (listeners, state) and let the wrong-network bar take over. A rejected connection itself still throws.
          async connect(this: Record<string, any>, p: Record<string, unknown> = {}) {
            try {
              return await c.connect.call(this, p);
            } catch (err) {
              const accounts = await this.getAccounts().catch(() => [] as string[]);
              if (!accounts.length) throw err;
              return c.connect.call(this, { ...p, isReconnecting: true });
            }
          },
        } as never;
      }),
  };
};

/**
 * MetaMask over WalletConnect. The WalletConnect relay stores a request for minutes, so MetaMask can wake up from the
 * background and still find it; the SDK relay drops requests sent while MetaMask's own socket is asleep (no popup on iOS).
 * The session requests eip155:1301 up front (all wagmi chains are optionalChains), so no add or switch is needed.
 */
export const metaMaskWalletConnect = (opts: Opts): Wallet => {
  const base = walletConnectWallet(opts as never);
  const mm = metaMaskWallet(opts);
  return {
    ...base,
    id: "metaMaskWalletConnect",
    name: "MetaMask (WalletConnect)",
    shortName: "MetaMask WC",
    rdns: undefined,
    iconUrl: mm.iconUrl,
    iconBackground: mm.iconBackground,
    iconAccent: mm.iconAccent,
    installed: undefined,
    downloadUrls: mm.downloadUrls,
    mobile: { getUri: (uri: string) => `https://metamask.app.link/wc?uri=${encodeURIComponent(uri)}` },
    qrCode: { getUri: (uri: string) => `https://metamask.app.link/wc?uri=${encodeURIComponent(uri)}` },
  } as Wallet;
};
