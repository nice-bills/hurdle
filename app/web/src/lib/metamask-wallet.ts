"use client";

import type { Wallet } from "@rainbow-me/rainbowkit";
import { metaMaskWallet } from "@rainbow-me/rainbowkit/wallets";
import { createConnector } from "wagmi";
import { metaMask } from "wagmi/connectors";
import { numberToHex } from "viem";
import { unichainSepolia } from "./chain";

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
        const c = metaMask({
          dappMetadata: { connector: "rainbowkit", name: md?.name, iconUrl: md?.icons?.[0], url: md?.url },
          headless: true,
          checkInstallationImmediately: false,
          enableAnalytics: false,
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
        return { ...c, ...walletDetails } as never;
      }),
  };
};
