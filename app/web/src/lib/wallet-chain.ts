"use client";

import { numberToHex, SwitchChainError, UserRejectedRequestError } from "viem";
import { getAccount } from "wagmi/actions";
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
  signer?: { client?: { core?: { relayer?: { connected?: boolean; restartTransport?: () => Promise<void> } } } };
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
export async function refreshWalletChain(config: Config): Promise<number | undefined> {
  const { connector, chainId: cached, status } = getAccount(config);
  if (!connector || status !== "connected") return undefined;
  try {
    const provider = (await connector.getProvider()) as WcProvider | undefined;
    if (!provider) return undefined;
    let real: number | undefined;
    if (connector.type === "walletConnect") real = provider.chainId;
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

/** The user says the wallet is already on `chainId` (their wallet showed "switched"): trust it and re-route requests there. */
export async function trustWalletChain(config: Config, chainId: number) {
  const { connector } = getAccount(config);
  if (!connector) return;
  const provider = (await connector.getProvider()) as WcProvider | undefined;
  adopt(connector as unknown as Conn, provider, chainId);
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
    void refreshWalletChain(w.config);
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
    if (c.type !== "walletConnect") return c as never;
    const origSetup = c.setup;
    const origSwitch = c.switchChain;
    return {
      ...c,
      async setup(this: Conn & Record<string, any>) {
        await origSetup?.call(this);
        try {
          const provider = (await this.getProvider()) as WcProvider | undefined;
          if (provider) {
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
        const changed = new Promise<void>((resolve) => {
          const on = ({ chainId }: { chainId?: number }) => {
            if (chainId === params.chainId) {
              (config.emitter as any).off("change", on);
              resolve();
            }
          };
          (config.emitter as any).on("change", on);
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, rej) => {
          timer = setTimeout(() => rej(new SwitchChainError(new SwitchTimeoutError())), timing.switchMs);
        });
        try {
          await Promise.race([missing, changed, timeout]);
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
