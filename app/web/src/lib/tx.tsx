"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { Abi, Address, TransactionReceipt } from "viem";
import { useAccount } from "wagmi";
import { getAccount, simulateContract, switchChain, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { wagmiConfig } from "@/components/providers";
import { CHAIN_ID, txUrl } from "./chain";
import { isSwitchTimeout, needsReconnect, refreshWalletChain } from "./wallet-chain";
import { decodeError, type DecodedError } from "./errors";

export type TxPhase = "idle" | "simulating" | "signing" | "pending" | "confirmed" | "failed";
export type TxState = { phase: TxPhase; label?: string; hash?: `0x${string}`; error?: DecodedError };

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

export type WriteReq = { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[]; /** msg.value (native ETH vaults) */ value?: bigint };

/** simulate (decodes custom errors before the wallet opens) → sign → wait, with one shared status line. */
export function useTx() {
  const qc = useQueryClient();
  const { address } = useAccount();
  const [state, setState] = useState<TxState>({ phase: "idle" });

  const run = useCallback(
    async (label: string, req: WriteReq): Promise<TransactionReceipt | null> => {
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
          const simulated = simulateContract(wagmiConfig, { ...(req as object), account: acct.address, chainId: CHAIN_ID } as never).catch((e) => e);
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
          const sim = await simulateContract(wagmiConfig, { ...(req as object), account: acct.address, chainId: CHAIN_ID } as never);
          setState({ phase: "signing", label });
          hash = await withSignTimeout(writeContract(wagmiConfig, (sim as unknown as { request: never }).request));
        }
        setState({ phase: "pending", label, hash });
        const rc = await waitForTransactionReceipt(wagmiConfig, { hash, chainId: CHAIN_ID });
        if (rc.status !== "success") {
          setState({ phase: "failed", label, hash, error: { title: "Reverted onchain", detail: "The transaction was mined but reverted. Open it on the explorer for the trace." } });
          return null;
        }
        setState({ phase: "confirmed", label, hash });
        // Public RPC nodes lag a few seconds behind the receipt; re-read until they catch up (stale share balance seen live).
        qc.invalidateQueries();
        for (const ms of [1500, 4000, 8000, 15000]) setTimeout(() => qc.invalidateQueries(), ms);
        return rc;
      } catch (e) {
        if (needsReconnect(e)) {
          setState({ phase: "failed", label, error: { title: "Reconnect your wallet", detail: "This wallet session is out of date. Disconnect it from the wallet button, connect again, then retry." } as DecodedError });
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
    [qc],
  );

  const busy = state.phase === "simulating" || state.phase === "signing" || state.phase === "pending";
  return { run, state, busy, reset: () => setState({ phase: "idle" }), connected: Boolean(address) };
}

// The progress card lives in its own file so visual work never touches the tx logic above.
export { TxStatus } from "@/components/tx-status";
