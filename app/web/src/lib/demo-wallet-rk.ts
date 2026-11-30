"use client";

import type { Wallet } from "@rainbow-me/rainbowkit";
import { injected } from "wagmi/connectors";
import { DEMO_WALLET_ID, demoProvider } from "./demo-wallet";

const ICON =
  "data:image/svg+xml;base64," +
  (typeof btoa === "function"
    ? btoa(
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#111"/><path d="M14 38h36M20 38V26h24v12M26 26v-6h12v6" stroke="#fff" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
      )
    : "");

/** In-browser throwaway testnet wallet: signs locally, so a phone never leaves the page. */
export const demoWallet = (): Wallet => ({
  id: DEMO_WALLET_ID,
  name: "Demo wallet (testnet only)",
  shortName: "Demo wallet",
  iconUrl: ICON,
  iconBackground: "#111111",
  installed: true,
  createConnector: (walletDetails) => (config) => ({
    ...injected({ target: { id: DEMO_WALLET_ID, name: "Demo wallet", provider: demoProvider() as never }, shimDisconnect: true })(config),
    ...walletDetails,
  }),
});
