"use client";

import { createPublicClient, createWalletClient, custom, getAddress, http, toHex, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { unichainSepolia, CHAIN_ID } from "./chain";

/**
 * Testnet-only throwaway wallet. The private key is generated in this browser, kept in localStorage and never sent anywhere
 * or logged. It is exposed to wagmi as an EIP-1193 provider that signs locally, so there is no app switch and no popup.
 */
const KEY = "hurdle-demo-key";
export const DEMO_WALLET_ID = "hurdle-demo";
export const DEMO_EVENT = "hurdle-demo-change";

const rpc = http(unichainSepolia.rpcUrls.default.http[0], { batch: true });

function readKey(): Hex | null {
  try {
    const k = localStorage.getItem(KEY);
    return k && /^0x[0-9a-fA-F]{64}$/.test(k) ? (k as Hex) : null;
  } catch {
    return null;
  }
}

// If localStorage is blocked, the key lives for this page load only.
let memoryKey: Hex | null = null;

function ensureKey(): Hex {
  const k = readKey() ?? memoryKey;
  if (k) return k;
  const fresh = generatePrivateKey();
  memoryKey = fresh;
  try {
    localStorage.setItem(KEY, fresh);
  } catch {}
  window.dispatchEvent(new Event(DEMO_EVENT));
  return fresh;
}

export const demoAddress = (): Address | null => {
  const k = readKey() ?? memoryKey;
  return k ? privateKeyToAccount(k).address : null;
};
/** false when localStorage is blocked or wiped (Safari private mode): the key then only lives in memory for this page load. */
export const demoKeyPersisted = (): boolean => readKey() !== null;
export const exportDemoKey = (): Hex | null => readKey() ?? memoryKey;
export function resetDemoWallet() {
  memoryKey = null;
  try {
    localStorage.removeItem(KEY);
  } catch {}
  window.dispatchEvent(new Event(DEMO_EVENT));
}

const hexNum = (v: unknown) => (v === undefined || v === null ? undefined : BigInt(v as string | number | bigint));

/** Minimal EIP-1193 provider backed by the local key. Reads go straight to the chain RPC. */
export function demoProvider() {
  const pub = createPublicClient({ chain: unichainSepolia, transport: rpc });
  const listeners = new Map<string, Set<(...a: unknown[]) => void>>();
  return {
    isHurdleDemo: true,
    on(ev: string, fn: (...a: unknown[]) => void) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(fn);
    },
    removeListener(ev: string, fn: (...a: unknown[]) => void) {
      listeners.get(ev)?.delete(fn);
    },
    async request({ method, params }: { method: string; params?: unknown }): Promise<unknown> {
      const p = (params ?? []) as unknown[];
      switch (method) {
        case "eth_requestAccounts":
          return [privateKeyToAccount(ensureKey()).address];
        case "eth_accounts": {
          const a = demoAddress();
          return a ? [a] : [];
        }
        case "eth_chainId":
          return toHex(CHAIN_ID);
        case "net_version":
          return String(CHAIN_ID);
        case "wallet_switchEthereumChain":
        case "wallet_addEthereumChain":
        case "wallet_requestPermissions":
          return null;
        case "wallet_getPermissions":
          return [];
        case "eth_sendTransaction": {
          const k = readKey() ?? memoryKey;
          if (!k) throw new Error("Demo wallet has no key");
          const account = privateKeyToAccount(k);
          const t = p[0] as { to?: Address; data?: Hex; value?: Hex; gas?: Hex; nonce?: Hex };
          const wc = createWalletClient({ account, chain: unichainSepolia, transport: rpc });
          return wc.sendTransaction({
            to: t.to ? getAddress(t.to) : undefined,
            data: t.data,
            value: hexNum(t.value),
            gas: hexNum(t.gas),
          } as never);
        }
        case "personal_sign": {
          const k = readKey() ?? memoryKey;
          if (!k) throw new Error("Demo wallet has no key");
          return privateKeyToAccount(k).signMessage({ message: { raw: p[0] as Hex } });
        }
        case "eth_sign":
          throw new Error("eth_sign is not supported");
        case "eth_signTypedData_v4": {
          const k = readKey() ?? memoryKey;
          if (!k) throw new Error("Demo wallet has no key");
          const td = typeof p[1] === "string" ? JSON.parse(p[1]) : p[1];
          return privateKeyToAccount(k).signTypedData(td);
        }
        default:
          return pub.request({ method, params } as never);
      }
    },
  };
}
