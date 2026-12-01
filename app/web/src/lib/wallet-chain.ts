"use client";

import { numberToHex, SwitchChainError, UserRejectedRequestError } from "viem";
import { disconnect as wagmiDisconnect, getAccount } from "wagmi/actions";
import type { Config, CreateConnectorFn } from "wagmi";

/**
 * WalletConnect hardening for phone wallets (MetaMask mobile via RainbowKit).
 *
 * Known failure: the wallet switches network (it shows "Network successfully switched") but the dapp never hears
 * `chainChanged` because iOS suspended Safari's relay socket while the wallet was in front. wagmi's walletConnect
 * `switchChain` waits for that event forever, so RainbowKit's sheet stays on "Confirm in Wallet" and the header
 * keeps saying "Wrong network". This wrapper (1) settles the switch when the request itself resolves, (2) gives it a
 * timeout, (3) restarts the relay socket and adopts the provider's chain when the tab comes back to the front.
 */

export const timing = { switchMs: 15_000 };
export class SwitchTimeoutError extends Error {
  constructor() {
    super("The wallet did not answer the network switch in time.");
    this.name = "SwitchTimeoutError";
  }
}
export const isSwitchTimeout = (e: unknown) => e instanceof SwitchTimeoutError || (e as { cause?: unknown })?.cause instanceof SwitchTimeoutError;

type WcProvider = {
  chainId?: number;
  accounts?: string[];
  request(a: { method: string; params?: unknown[] }): Promise<unknown>;
  persist?: () => void;
  session?: { topic?: string; namespaces?: Record<string, { accounts?: string[]; methods?: string[] }> };
  signer?: {
    client?: {
      core?: { relayer?: { connected?: boolean; restartTransport?: () => Promise<void> } };
      request?: (a: { topic: string; chainId: string; request: { method: string; params?: unknown[] } }) => Promise<unknown>;
      session?: { get?: (topic: string) => { namespaces?: Record<string, { accounts?: string[] }> } };
    };
  };
};
type Conn = {
  type: string;
  uid: string;
  getProvider(): Promise<unknown>;
  onChainChanged?: (chain: string | number) => void;
};

/** Point both the WalletConnect provider (which routes requests to eip155:<chainId>) and wagmi's cache at `chainId`. */
function adopt(connector: Conn, provider: WcProvider | undefined, chainId: number) {
  if (provider && connector.type === "walletConnect") {
    provider.chainId = chainId;
    try {
      provider.persist?.();
    } catch {}
  }
  connector.onChainChanged?.(numberToHex(chainId));
}

/**
 * Re-read which chain the wallet is really on and bring wagmi's cache in line.
 * Injected wallets answer eth_chainId from the wallet; for WalletConnect the provider's own chainId is the source.
 * Returns the chain id, or undefined when it could not be read.
 */
export async function refreshWalletChain(config: Config | undefined = boundConfig): Promise<number | undefined> {
  if (!config?.state) return undefined;
  const { connector, chainId: cached, status } = getAccount(config);
  if (!connector || status !== "connected") return undefined;
  try {
    const provider = (await connector.getProvider()) as WcProvider | undefined;
    if (!provider) return undefined;
    let real: number | undefined;
    if (connector.type === "walletConnect") {
      // The provider's chainId is local; trust it only when the wallet's session covers that chain.
      const have = sessionChainIds(provider);
      real = provider.chainId && (!have.length || have.includes(provider.chainId) || isConfirmedChain(provider, provider.chainId)) ? provider.chainId : have[0];
    }
    else if (connector.type === "metaMask") real = await readSdkChain(() => connector.getProvider());
    else {
      const hex = (await provider.request({ method: "eth_chainId" })) as string;
      real = Number(hex);
    }
    if (real && real !== cached) (connector as unknown as Conn).onChainChanged?.(numberToHex(real));
    return real;
  } catch {
    return undefined;
  }
}

let boundConfig: Config | undefined;
/** The real wagmi Config (not the per-connector config passed to connector factories). */
export function bindWagmiConfig(config: Config) {
  boundConfig = config;
  if (typeof window !== "undefined" && !(window as unknown as { __hurdleRej?: boolean }).__hurdleRej) {
    (window as unknown as { __hurdleRej?: boolean }).__hurdleRej = true;
    // Expired WalletConnect pairings reject with no one listening; they are harmless noise.
    window.addEventListener("unhandledrejection", (e) => {
      if (/proposal expired|expired.*proposal|no matching key/i.test(String((e.reason as { message?: string })?.message ?? e.reason))) e.preventDefault();
    });
  }
}

let lastKnown: number | undefined;
/** Honest chain read for the MetaMask SDK: never invents a chain (RainbowKit's wrapper falls back to chains[0], which hid a mainnet wallet). */
async function readSdkChain(getProvider: () => Promise<unknown>): Promise<number> {
  const provider = (await getProvider()) as (WcProvider & { getChainId?: () => string | null }) | undefined;
  const raw = provider?.getChainId?.() || ((await provider?.request({ method: "eth_chainId" })) as string | undefined);
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return (lastKnown = n);
  return lastKnown ?? 1;
}

let listening = false;
const watched = new Set<{ connector: Conn; provider: WcProvider; config: Config }>();

async function wake() {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  for (const w of watched) {
    try {
      const relayer = w.provider.signer?.client?.core?.relayer;
      if (relayer && relayer.connected === false) await relayer.restartTransport?.();
    } catch {}
    if (sessionLooksDead(w.provider as never)) {
      watched.delete(w);
      await dropStaleSession(w.provider, "wake-expired");
      continue;
    }
    if (boundConfig) void refreshWalletChain(boundConfig).catch(() => {});
  }
}

function listen() {
  if (listening || typeof window === "undefined") return;
  listening = true;
  document.addEventListener("visibilitychange", wake);
  window.addEventListener("pageshow", wake);
  window.addEventListener("focus", wake);
}

/** Wrap a connector factory so WalletConnect-based connectors get the hardened switchChain and wake-up handling. */
export function hardenWalletConnect(create: CreateConnectorFn): CreateConnectorFn {
  return ((config: Parameters<CreateConnectorFn>[0]) => {
    const c = create(config) as unknown as Record<string, any>;
    if (c.type === "metaMask") return hardenMetaMask(c, config) as never;
    if (c.type !== "walletConnect") return c as never;
    const origSetup = c.setup;
    const origSwitch = c.switchChain;
    const origConnect = c.connect;
    return {
      ...c,
      async connect(this: Conn & Record<string, any>, params: Record<string, unknown> = {}) {
        try {
          await purgeOldSessions((await this.getProvider()) as WcProvider);
        } catch {}
        return origConnect.call(this, params);
      },
      async setup(this: Conn & Record<string, any>) {
        await origSetup?.call(this);
        try {
          const provider = (await this.getProvider()) as WcProvider | undefined;
          if (provider) {
            patchWalletConnectProvider(provider);
            watched.add({ connector: this, provider, config: config as unknown as Config });
            listen();
          }
        } catch {}
      },
      async switchChain(this: Conn & Record<string, any>, params: { chainId: number }) {
        const provider = (await this.getProvider()) as WcProvider | undefined;
        const chain = (config.chains as readonly { id: number }[]).find((x) => x.id === params.chainId);
        if (!provider || !chain) return origSwitch.call(this, params);
        const hex = numberToHex(params.chainId);
        const req = provider.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
        const settled = req.then(() => {
          adopt(this, provider, params.chainId);
        });
        // Wallet says "unknown chain" (4902): fall back to wagmi's add-chain path.
        const missing = settled.catch((err: { code?: number; message?: string }) => {
          if (/user rejected/i.test(err?.message ?? "") || err?.code === 4001) throw new UserRejectedRequestError(err as Error);
          throw err;
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new SwitchChainError(new SwitchTimeoutError())), timing.switchMs);
        });
        try {
          await Promise.race([missing, timeout]);
          return chain;
        } catch (err) {
          if (err instanceof UserRejectedRequestError || isSwitchTimeout(err)) throw err;
          return origSwitch.call(this, params);
        } finally {
          clearTimeout(timer);
        }
      },
    } as never;
  }) as CreateConnectorFn;
}

const HURDLE_CHAIN_PARAMS = (chain: any) => ({
  chainId: numberToHex(chain.id),
  chainName: chain.name,
  nativeCurrency: chain.nativeCurrency,
  rpcUrls: [...chain.rpcUrls.default.http],
  blockExplorerUrls: chain.blockExplorers?.default?.url ? [chain.blockExplorers.default.url] : undefined,
});

/** MetaMask SDK (mobile deep link): honest chain reads, and a switch that sends the full add-chain params (MetaMask switches if it already has the network). */
function hardenMetaMask(c: Record<string, any>, config: any) {
  const origSwitch = c.switchChain;
  return {
    ...c,
    async getChainId(this: Conn) {
      return readSdkChain(() => this.getProvider());
    },
    async switchChain(this: Conn & Record<string, any>, params: { chainId: number }) {
      const chain = (config.chains as any[]).find((x) => x.id === params.chainId);
      if (!chain) return origSwitch.call(this, params);
      const provider = (await this.getProvider()) as WcProvider;
      const started = Date.now();
      try {
        await provider.request({ method: "wallet_addEthereumChain", params: [HURDLE_CHAIN_PARAMS(chain)] });
      } catch (err: any) {
        if (err?.code === 4001 || /user rejected/i.test(err?.message ?? "")) throw new UserRejectedRequestError(err);
        throw new SwitchChainError(err);
      }
      // Only believe the wallet: wait for eth_chainId to really say so.
      while (Date.now() - started < timing.switchMs) {
        if ((await readSdkChain(() => this.getProvider())) === params.chainId) {
          this.onChainChanged?.(numberToHex(params.chainId));
          return chain;
        }
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new SwitchChainError(new SwitchTimeoutError());
    },
  };
}

export class WalletReconnectNeeded extends Error {
  constructor() {
    super("Reconnect your wallet: disconnect it, connect again, then retry.");
    this.name = "WalletReconnectNeeded";
  }
}
/** True if `e` or anything in its cause chain is a WalletReconnectNeeded. */
export function needsReconnect(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 6; x = x.cause, i++) if (x instanceof WalletReconnectNeeded || x.name === "WalletReconnectNeeded") return true;
  return false;
}

const DEFAULT_METHODS = ["eth_sendTransaction", "eth_signTransaction", "eth_sign", "personal_sign", "eth_signTypedData", "eth_signTypedData_v4", "wallet_switchEthereumChain", "wallet_addEthereumChain"];
type Eip155Rpc = { namespace?: { methods?: string[] } } | undefined;

/**
 * Sessions restored after a reload can leave @walletconnect/universal-provider's eip155 namespace without `methods`
 * (they come from the dapp's connect() options, which a restored session never ran). The next eth_sendTransaction then
 * throws "undefined is not an object (evaluating 'this.namespace.methods.includes')". Fill them from the session.
 */
export function repairNamespace(provider: WcProvider & { session?: { namespaces?: Record<string, { methods?: string[] }> } }): boolean {
  const rp = (provider.signer as unknown as { rpcProviders?: Record<string, Eip155Rpc> } | undefined)?.rpcProviders?.eip155;
  if (!rp?.namespace) return false;
  if (!Array.isArray(rp.namespace.methods)) {
    const m = provider.session?.namespaces?.eip155?.methods;
    rp.namespace.methods = Array.isArray(m) && m.length ? [...m] : [...DEFAULT_METHODS];
  }
  return true;
}

/**
 * Hardening on the WalletConnect provider instance:
 *  - its own chainChanged echo (`wallet_switchEthereumChain` with an UNPREFIXED id like "1"/"515" sent TO the wallet) is replaced
 *    by a local default-chain update: the wallet already switched, nothing is sent to it;
 *  - request() repairs a namespace without methods, retries once, and otherwise says "Reconnect your wallet".
 */
/** Chains the wallet's WalletConnect session really covers for this account (from the session's eip155 accounts, fresh from the client store). */
export function sessionChainIds(provider: WcProvider): number[] {
  const topic = provider.session?.topic;
  let fresh: { namespaces?: Record<string, { accounts?: string[] }> } | undefined;
  try {
    fresh = topic ? provider.signer?.client?.session?.get?.(topic) : undefined;
  } catch {
    // topic not in the SignClient store: fall back to the provider's own copy
  }
  const accounts = fresh?.namespaces?.eip155?.accounts ?? provider.session?.namespaces?.eip155?.accounts;
  if (!Array.isArray(accounts)) return [];
  return [...new Set(accounts.map((a) => Number(a.split(":")[1])).filter((n) => Number.isFinite(n)))];
}

const isUnknownChain = (e: any) => e?.code === 4902 || e?.data?.originalError?.code === 4902 || /4902|unrecogni[sz]ed chain|not been added|wasn.t added|unknown chain/i.test(String(e?.message ?? ""));
const isRejected = (e: any) => e?.code === 4001 || /user rejected|rejected the request/i.test(String(e?.message ?? ""));

/**
 * A REAL chain switch over WalletConnect. The request goes to the wallet over the relay, on a chain the session already has
 * (UniversalProvider alone only flips its local default chain, which looked like success in 1 ms and left MetaMask on mainnet).
 * On 4902 it sends wallet_addEthereumChain with the full chain params. Success means the session now covers `chainId`.
 */
/** Chains the wallet itself confirmed per WalletConnect session topic (its reply to our switch/add request, or its own chainChanged event). */
const confirmed = new Map<string, Set<number>>();
const markConfirmed = (topic: string | undefined, id: number) => {
  if (!topic || !id) return;
  (confirmed.get(topic) ?? confirmed.set(topic, new Set()).get(topic)!).add(id);
};
export const isConfirmedChain = (provider: WcProvider, id: number) => Boolean(provider.session?.topic && confirmed.get(provider.session.topic)?.has(id));
export const forgetConfirmedChain = (provider: WcProvider, id?: number) => {
  const t = provider.session?.topic;
  if (!t) return;
  if (id === undefined) confirmed.delete(t);
  else confirmed.get(t)?.delete(id);
};

export async function realSwitchWalletConnect(provider: WcProvider, chainId: number): Promise<void> {
  const topic = provider.session?.topic;
  const client = provider.signer?.client;
  if (!topic || !client?.request) throw new WalletReconnectNeeded();
  const have = sessionChainIds(provider);
  if ((have.includes(chainId) || isConfirmedChain(provider, chainId)) && provider.chainId === chainId) return;
  const via = have.includes(provider.chainId ?? -1) ? (provider.chainId as number) : (have[0] ?? 1);
  const send = (method: string, params: unknown[]) => client.request!({ topic, chainId: `eip155:${via}`, request: { method, params } });
  const hex = numberToHex(chainId);
  const deadline = Date.now() + timing.switchMs;
  const timeout = () => new SwitchChainError(new SwitchTimeoutError());
  const within = <T,>(p: Promise<T>) =>
    Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(timeout()), Math.max(0, deadline - Date.now())))]);
  try {
    if (!have.includes(chainId)) {
      try {
        await within(send("wallet_switchEthereumChain", [{ chainId: hex }]));
      } catch (e) {
        if (isRejected(e)) throw new UserRejectedRequestError(e as Error);
        if (!isUnknownChain(e)) throw e;
        const chain = (boundConfig?.chains as any[] | undefined)?.find((c) => c.id === chainId);
        if (!chain) throw e;
        await within(send("wallet_addEthereumChain", [HURDLE_CHAIN_PARAMS(chain)]));
      }
    }
    // The wallet answered over the relay (or the session already covers the chain): that is its confirmation. Some wallets
    // switch without ever sending session_update, so the session is not required to change.
    markConfirmed(topic, chainId);
  } catch (e) {
    if (isRejected(e) && !(e instanceof UserRejectedRequestError)) throw new UserRejectedRequestError(e as Error);
    throw e;
  }
  provider.chainId = chainId;
  try {
    provider.persist?.();
    (provider.signer as unknown as { setDefaultChain?: (c: string) => void } | undefined)?.setDefaultChain?.(`eip155:${chainId}`);
  } catch {}
}

const WALLET_WRONG_NETWORK = /unknown account|method is not available|method not available/i;
/** -32602 "unknown account" / -32601 "method is not available": the wallet's session does not cover the chain we sent to. */
export function isWrongNetworkError(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 6; x = x.cause, i++) {
    if ((x.code === -32602 || x.code === -32601 || x.code === -32603) && WALLET_WRONG_NETWORK.test(String(x.message ?? x.details ?? ""))) return true;
    if (WALLET_WRONG_NETWORK.test(String(x.details ?? x.shortMessage ?? ""))) return true;
  }
  return false;
}

/**
 * Stop waiting after 45 s, but keep the request alive: approving MetaMask's high-risk warning can take longer, and the session
 * is fine. A late "Invalid Id" still cleans the session up.
 */
const capTx = <T,>(p: Promise<T>, onLateDead: (e: unknown) => void): Promise<T> => {
  let t: ReturnType<typeof setTimeout>;
  const slow = new Promise<never>((_, rej) => {
    t = setTimeout(() => {
      p.catch((e) => {
        if (isNoSessionError(e)) onLateDead(e);
      });
      rej(new WalletSlow(p));
    }, WC_REQUEST_TIMEOUT_MS.tx);
  });
  return Promise.race([p, slow]).finally(() => clearTimeout(t));
};
export function patchWalletConnectProvider(provider: WcProvider) {
  const p = provider as WcProvider & { __hurdlePatched?: boolean; switchEthereumChain?: (id: number) => void };
  if (p.__hurdlePatched) return;
  p.__hurdlePatched = true;
  p.switchEthereumChain = (id: number) => {
    try {
      (p.signer as unknown as { setDefaultChain?: (c: string) => void } | undefined)?.setDefaultChain?.(`eip155:${id}`);
    } catch {}
  };
  try {
    const cl = p.signer?.client as unknown as { on?: (e: string, f: (x: any) => void) => void } | undefined;
    for (const name of ["session_delete", "session_expire", "session_update", "session_event", "session_proposal_expire"]) {
      cl?.on?.(name, (ev) => {
        const ns = ev?.params?.namespaces?.eip155;
        wcLog(`client ${name} topic=${String(ev?.topic ?? ev ?? "").slice(0, 8)} ${ev?.params?.event ? `event=${ev.params.event.name}:${String(ev.params.event.data).slice(0, 12)} chain=${ev.params.chainId}` : ""} ${ns ? `chains=${(ns.accounts ?? []).map((a: string) => a.split(":")[1]).join(",")}` : ""} ${ev?.id && name === "session_delete" ? "(wallet sent wc_sessionDelete)" : ""}`);
      });
    }
  } catch {}
  try {
    (p.signer?.client as unknown as { on?: (e: string, f: (x: any) => void) => void } | undefined)?.on?.("session_event", (ev) => {
      const name = ev?.params?.event?.name;
      if (name !== "chainChanged" || (p.session?.topic && ev?.topic && ev.topic !== p.session.topic)) return;
      const raw = String(ev?.params?.event?.data ?? "");
      const n = raw.startsWith("0x") ? parseInt(raw, 16) : Number(raw.split(":").pop());
      if (Number.isFinite(n) && n > 0) markConfirmed(p.session?.topic, n);
    });
  } catch {}
  const orig = p.request.bind(p) as (a: { method: string; params?: unknown[] }, e?: unknown) => Promise<unknown>;
  p.request = async (args: { method: string; params?: unknown[] }, expiry?: unknown) => {
    repairNamespace(p as never);
    if (args.method === "wallet_switchEthereumChain") {
      const id = Number(((args.params?.[0] as { chainId?: string | number } | undefined)?.chainId ?? 0) as string);
      await realSwitchWalletConnect(p, id);
      return null;
    }
    if (args.method === "eth_sendTransaction") {
      // Never send to a chain the wallet's session does not cover (MetaMask answers -32602 unknown account).
      const tx = (args.params?.[0] ?? {}) as { chainId?: string | number };
      const target = tx.chainId ? Number(tx.chainId) : (p.chainId as number | undefined);
      const have = sessionChainIds(p);
      if (target && have.length && !have.includes(target) && !isConfirmedChain(p, target)) await realSwitchWalletConnect(p, target);
    }
    try {
      return await (args.method === "eth_sendTransaction" ? capTx(orig(args, expiry), () => void dropStaleSession(p, "late-invalid-id")) : orig(args, expiry));
    } catch (err) {
      if (err instanceof WalletSlow) throw err; // keep the session and the request alive
      if (err instanceof StaleWalletSession) {
        await dropStaleSession(p, "request-timeout");
        throw err;
      }
      if (isNoSessionError(err)) {
        // "No matching key" is thrown by ANY SignClient that lacks a topic (sibling WalletConnect connectors share one core).
        // Only a wallet-side "Invalid Id" or a topic that is really gone from OUR store means the session is dead.
        const walletSide = /invalid id/i.test(String((err as Error)?.message ?? "")) || (err as { code?: number })?.code === 1;
        if (!walletSide && topicInStore(p)) {
          wcLog(`ignored "${String((err as Error)?.message).slice(0, 60)}" on ${args.method}: topic ${p.session?.topic?.slice(0, 8)} is still in the store`);
          throw err;
        }
        await dropStaleSession(p, `request:${args.method}:${walletSide ? "wallet-invalid-id" : "topic-missing"}`);
        throw new StaleWalletSession();
      }
      // The wallet says it is not on that chain after all: forget our confirmation so the next tap switches for real.
      if (args.method === "eth_sendTransaction" && isWrongNetworkError(err)) forgetConfirmedChain(p);
      if (/namespace|not approved|not configured/i.test(String((err as Error)?.message ?? err)) && !/user rejected/i.test(String((err as Error)?.message))) {
        if (repairNamespace(p as never)) {
          try {
            return await orig(args, expiry);
          } catch (e2) {
            if (!/namespace/i.test(String((e2 as Error)?.message))) throw e2;
          }
        }
        throw new WalletReconnectNeeded();
      }
      throw err;
    }
  };
}

// ---- stale WalletConnect sessions (MetaMask dropped the topic, the app still holds it) ----

export const WC_REQUEST_TIMEOUT_MS = { tx: 45_000 };
export class StaleWalletSession extends Error {
  constructor() {
    super("MetaMask lost this connection. Tap Connect to link it again.");
    this.name = "StaleWalletSession";
  }
}
/** The wallet has not answered yet. The request is still alive: `late` settles when it does (a tx hash, or an error). */
export class WalletSlow extends Error {
  late: Promise<unknown>;
  constructor(late: Promise<unknown>) {
    super("No answer from MetaMask yet.");
    this.name = "WalletSlow";
    this.late = late;
  }
}
export function findWalletSlow(e: unknown): WalletSlow | undefined {
  for (let x: any = e, i = 0; x && i < 6; x = x.cause, i++) if (x instanceof WalletSlow || x.name === "WalletSlow") return x as WalletSlow;
  return undefined;
}
export function isStaleSession(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 6; x = x.cause, i++) if (x instanceof StaleWalletSession || x.name === "StaleWalletSession") return true;
  return false;
}
/** MetaMask mobile answers {code: 1, message: "Invalid Id"} for a topic it no longer has (metamask-mobile#10074). */
export function isNoSessionError(e: unknown): boolean {
  for (let x: any = e, i = 0; x && i < 6; x = x.cause, i++) {
    const msg = String(x.message ?? x.details ?? x.shortMessage ?? "");
    if (x.code === 1 && /invalid id/i.test(msg)) return true;
    if (/invalid id|no matching key|session.*(not found|doesn.t exist|expired)|topic.*(not found|expired)/i.test(msg) && !/user rejected/i.test(msg)) return true;
  }
  return false;
}

export const wcLog = (msg: string) => {
  try {
    console.info(`[hurdle:wc] ${msg}`);
  } catch {}
};
/** Does the SignClient store (what requests are validated against) still hold the provider's active topic? */
export function topicInStore(provider: WcProvider): boolean {
  const t = provider.session?.topic;
  if (!t) return false;
  try {
    provider.signer?.client?.session?.get?.(t);
    return true;
  } catch {
    return false;
  }
}

/** Drop a dead WalletConnect session locally: remove it from the client store, then disconnect wagmi. Nothing is sent to the wallet. */
export async function dropStaleSession(provider: WcProvider | undefined, tag = "?", config: Config | undefined = boundConfig) {
  const topic = provider?.session?.topic;
  wcLog(`dropStaleSession tag=${tag} topic=${topic?.slice(0, 8) ?? "none"} from=${(new Error().stack ?? "").split("\n").slice(2, 5).map((l) => l.trim().slice(0, 70)).join(" < ")}`);
  try {
    const client = provider?.signer?.client as unknown as { session?: { delete?: (t: string, r: unknown) => Promise<void> | void }; core?: { pairing?: { pairings?: { delete?: (t: string, r: unknown) => unknown } } } } | undefined;
    if (topic) await client?.session?.delete?.(topic, { code: 6000, message: "User disconnected." });
  } catch {}
  try {
    if (provider?.signer) (provider.signer as unknown as { session?: unknown }).session = undefined;
  } catch {}
  if (topic) confirmed.delete(topic);
  try {
    if (config?.state) await wagmiDisconnect(config);
  } catch {}
}

/** True if the session's `expiry` (unix seconds) has passed, or the client no longer has the topic. */
export function sessionLooksDead(provider: WcProvider & { session?: { topic?: string; expiry?: number } }): boolean {
  const s = provider.session;
  if (!s?.topic) return false;
  if (typeof s.expiry === "number" && s.expiry * 1000 < Date.now()) return true;
  try {
    provider.signer?.client?.session?.get?.(s.topic);
    return false;
  } catch {
    return true; // SignClient's store throws "No matching key" for an unknown topic
  }
}

/**
 * MetaMask keeps every session the dapp ever opened and re-emits chainChanged/accountsChanged to all of them; topics this app
 * already forgot raise unhandled "No matching key" errors. Before connecting, end every session except the active one (tells the
 * wallet via wc_sessionDelete, best effort) and forget inactive pairings.
 */
export async function purgeOldSessions(provider: WcProvider) {
  const client = provider.signer?.client as unknown as
    | { session?: { getAll?: () => { topic: string }[] }; disconnect?: (a: { topic: string; reason: unknown }) => Promise<void>; core?: { pairing?: { getPairings?: () => { topic: string; active?: boolean }[]; disconnect?: (a: { topic: string }) => Promise<void> } } }
    | undefined;
  if (!client?.session?.getAll) return;
  const keep = provider.session?.topic;
  let ended = 0;
  for (const s of client.session.getAll()) {
    if (s.topic === keep) continue;
    try {
      await client.disconnect?.({ topic: s.topic, reason: { code: 6000, message: "User disconnected." } });
      ended++;
    } catch {}
  }
  let pairs = 0;
  try {
    for (const pr of client.core?.pairing?.getPairings?.() ?? []) {
      if (pr.active) continue;
      await client.core?.pairing?.disconnect?.({ topic: pr.topic }).then(() => pairs++).catch(() => {});
    }
  } catch {}
  if (ended || pairs) wcLog(`purged ${ended} old sessions, ${pairs} pairings (kept ${keep?.slice(0, 8) ?? "none"})`);
}
