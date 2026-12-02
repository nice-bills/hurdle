"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useRef } from "react";
import { usePathname } from "next/navigation";
import type { Abi, Address, TransactionReceipt } from "viem";
import { useAccount } from "wagmi";
import { getAccount, simulateContract, switchChain, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { wagmiConfig } from "@/components/providers";
import { CHAIN_ID, txUrl } from "./chain";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { findWalletSlow, isNoSessionError, isStaleSession, isSwitchTimeout, isWrongNetworkError, needsReconnect, refreshWalletChain } from "./wallet-chain";
import { decodeError, type DecodedError } from "./errors";
import { isActive, isFinal, txStore, useTxEntries } from "./tx-store";

export type TxPhase = "idle" | "simulating" | "signing" | "pending" | "confirmed" | "failed";
export type TxState = { phase: TxPhase; label?: string; hash?: `0x${string}`; error?: DecodedError; /** set on failures worth retrying as-is */ retry?: () => void };

const SIGN_TIMEOUT_MS = 120_000;
class WalletNoAnswer extends Error {
  constructor() {
    super("The wallet never answered the request.");
    this.name = "WalletNoAnswer";
  }
}
/** A wallet request that never reaches the app (relay drop, app asleep) must not leave the card on "Waiting for your wallet" forever. */
function withSignTimeout<T>(p: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new WalletNoAnswer()), SIGN_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

const SIMULATE_TIMEOUT_MS = 12_000;
class NetworkSlow extends Error {
  constructor() {
    super("The network did not answer in time.");
    this.name = "NetworkSlow";
  }
}
/** The Check step (simulate) is one RPC call: on a dropped phone network it hung 31 s. Cap it. */
function withSimTimeout<T>(p: Promise<T>): Promise<T> {
  let t: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, rej) => {
    t = setTimeout(() => rej(new NetworkSlow()), SIMULATE_TIMEOUT_MS);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

/**
 * When this app just confirmed a tx (e.g. an approve), public RPC nodes can lag a few seconds and simulate the next step
 * against the old state: back() then reverted in Check with an allowance underflow. Within 30 s of a confirmation, a failed
 * simulate is retried a few times before it is shown.
 */
let lastConfirmedAt = 0;
async function simulateFresh(args: never) {
  for (let i = 0; ; i++) {
    try {
      return await simulateContract(wagmiConfig, args);
    } catch (e) {
      if (i >= 5 || Date.now() - lastConfirmedAt > 30_000) throw e;
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

const IDLE: TxState = { phase: "idle" };
/**
 * This call site's tx state, kept in the app-level store (lib/tx-store.ts) so it survives route changes: a run keeps
 * updating it after the page unmounts, and the card shows again on return. A finished entry is dropped when its page
 * unmounts after the card has been seen.
 */
export function useTxSlot(name?: string) {
  const auto = useId();
  const path = usePathname();
  const key = name ? `${path}#${name}` : auto;
  const pathRef = useRef(path);
  pathRef.current = path;
  const entries = useTxEntries();
  const mine = entries.find((e) => e.key === key && e.path === path);
  const state = mine?.state ?? IDLE;
  const setState = useCallback((u: TxState | ((s: TxState) => TxState)) => {
    const cur = txStore.get(key);
    const prev = cur?.state ?? IDLE;
    const next = typeof u === "function" ? u(prev) : u;
    if (next.phase === "idle") return txStore.drop(key);
    // the page a run started on owns it, even if the user has since moved elsewhere
    const startPath = cur && !isFinal(prev) && prev.phase !== "idle" ? cur.path : pathRef.current;
    txStore.put({ key, path: startPath, state: next, seen: false, at: cur?.at ?? Date.now() });
  }, [key]);
  // the card for a finished run is on screen: mark it seen, so the pill elsewhere goes away
  useEffect(() => {
    if (mine && isFinal(mine.state) && !mine.seen) txStore.put({ ...mine, seen: true });
  }, [mine]);
  // leaving the page after seeing the result: forget it (an active run stays and keeps updating)
  useEffect(() => () => {
    const e = txStore.get(key);
    if (e && e.path === pathRef.current && isFinal(e.state)) txStore.drop(key);
  }, [key]);
  return [state, setState] as const;
}

export type WriteReq = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[]; /** msg.value (native ETH vaults) */ value?: bigint };

/** simulate (decodes custom errors before the wallet opens) → sign → wait, with one shared status line. */
/** `name` keeps this call site's progress across route changes (unique per page, e.g. "swap", "deposit"). */
export function useTx(name?: string) {
  const qc = useQueryClient();
  const { address } = useAccount();
  const [state, setState] = useTxSlot(name);
  const runRef = useRef<(label: string, req: WriteReq) => Promise<TransactionReceipt | null>>(async () => null);
  const { openConnectModal } = useConnectModal();
  const connectRef = useRef<(() => void) | undefined>(undefined);
  connectRef.current = openConnectModal;

  const run = useCallback(
    async (label: string, req: WriteReq): Promise<TransactionReceipt | null> => {
      // After the wallet returned a hash: wait for the receipt and finish the card. Also used when a hash arrives late.
      const settle = async (hash: `0x${string}`): Promise<TransactionReceipt | null> => {
        setState({ phase: "pending", label, hash });
        const rc = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: CHAIN_ID });
        if (rc.status !== "success") {
          setState({ phase: "failed", label, hash, error: { title: "Reverted onchain", detail: "The transaction was mined but reverted. Open it on the explorer for the trace." } });
          return null;
        }
        lastConfirmedAt = Date.now();
        setState({ phase: "confirmed", label, hash });
        // Public RPC nodes lag a few seconds behind the receipt; re-read until they catch up (stale share balance seen live).
        qc.invalidateQueries();
        for (const ms of [1500, 4000, 8000, 15000]) setTimeout(() => qc.invalidateQueries(), ms);
        return rc;
      };
      try {
        const acct = getAccount(wagmiConfig);
        if (!acct.address) throw new Error("Connect a wallet first.");
        if (acct.chainId !== CHAIN_ID) {
          // wagmi's cached chain can be stale (the wallet's chainChanged never arrived): re-read the wallet first, never assume.
          if ((await refreshWalletChain(wagmiConfig)) !== CHAIN_ID) {
            setState({ phase: "signing", label: "Switch to Unichain Sepolia" });
            try {
              await switchChain(wagmiConfig, { chainId: CHAIN_ID });
            } catch (e) {
              if (!isSwitchTimeout(e)) throw e;
              throw new Error("Your wallet is not on Unichain Sepolia. Open it, tap the network selector, pick Unichain Sepolia, then try again.");
            }
            if ((await refreshWalletChain(wagmiConfig)) !== CHAIN_ID) throw new Error("Your wallet is not on Unichain Sepolia yet. Switch network in the wallet, then try again.");
          }
        }
        const sdk = getAccount(wagmiConfig).connector?.type === "metaMask";
        let hash: `0x${string}`;
        if (sdk) {
          // MetaMask SDK on iOS deep-links from inside request(): any await after the tap (an RPC simulate) can use up Safari's
          // user-gesture window and the app opens with no popup. Send first; simulate concurrently only to explain a failure.
          const simulated = simulateFresh({ ...(req as object), account: acct.address, chainId: CHAIN_ID } as never).catch((e) => e);
          setState({ phase: "signing", label });
          try {
            hash = await withSignTimeout(writeContract(wagmiConfig, { ...(req as object), account: acct.address, chainId: CHAIN_ID } as never));
          } catch (e) {
            if (e instanceof WalletNoAnswer) throw e;
            const sim = await simulated;
            throw sim instanceof Error ? sim : e;
          }
        } else {
          setState({ phase: "simulating", label });
          const sim = await withSimTimeout(simulateFresh({ ...(req as object), account: acct.address, chainId: CHAIN_ID } as never));
          setState({ phase: "signing", label });
          hash = await withSignTimeout(writeContract(wagmiConfig, (sim as unknown as { request: never }).request));
        }
        return await settle(hash);
      } catch (e) {
        const slow = findWalletSlow(e);
        if (slow) {
          // 45 s without an answer: do NOT disconnect (a high-risk approval can take longer). The request stays alive; if the hash
          // arrives later the card resumes into Onchain / Done.
          setState({ phase: "failed", label, error: { title: "No answer from MetaMask yet", detail: "If you approved it, it will show here. Otherwise tap Connect to re-link." } as DecodedError, retry: () => connectRef.current?.() });
          void slow.late.then(
            (h) => {
              if (typeof h === "string" && /^0x[0-9a-fA-F]{64}$/.test(h)) void settle(h as `0x${string}`).catch((err) => setState({ phase: "failed", label, hash: h as `0x${string}`, error: decodeError(err) }));
            },
            (err) => {
              if (isNoSessionError(err)) {
                setState({ phase: "failed", label, error: { title: "MetaMask lost this connection", detail: "Tap Connect to link it again." } as DecodedError, retry: () => connectRef.current?.() });
              } else setState({ phase: "failed", label, error: decodeError(err) });
            },
          );
          return null;
        }
        if (isStaleSession(e)) {
          // MetaMask dropped this WalletConnect session (the lib already removed it locally): the retry button opens the connect modal.
          setState({ phase: "failed", label, error: { title: "MetaMask lost this connection", detail: "Tap Connect to link it again." } as DecodedError, retry: () => connectRef.current?.() });
          setTimeout(() => connectRef.current?.(), 300);
          return null;
        }
        if (isWrongNetworkError(e)) {
          setState({ phase: "failed", label, error: { title: "MetaMask is on another network", detail: "Tap the button again to switch to Unichain Sepolia in the wallet, then confirm." } as DecodedError });
          return null;
        }
        if (needsReconnect(e)) {
          setState({ phase: "failed", label, error: { title: "Reconnect your wallet", detail: "This wallet session is out of date. Disconnect it from the wallet button, connect again, then retry." } as DecodedError });
          return null;
        }
        if (e instanceof NetworkSlow) {
          setState({ phase: "failed", label, error: { title: "Network is slow or offline", detail: "The check didn't get an answer in 12 seconds. Nothing was sent. Tap Try again when you have signal." } as DecodedError, retry: () => void runRef.current(label, req) });
          return null;
        }
        if (e instanceof WalletNoAnswer) {
          setState({ phase: "failed", label, error: { title: "No answer from your wallet", detail: "The request never showed up. Tap the button to try again. If a request appears in the wallet later, reject it first." } as DecodedError });
          return null;
        }
        setState((s) => ({ phase: "failed", label, hash: s.hash, error: decodeError(e) }));
        return null;
      }
    },
    [qc, setState],
  );
  runRef.current = run;

  const busy = isActive(state);
  return { run, state, busy, reset: () => setState({ phase: "idle" }), connected: Boolean(address) };
}

// The progress card lives in its own file so visual work never touches the tx logic above.
export { TxStatus } from "@/components/tx-status";
