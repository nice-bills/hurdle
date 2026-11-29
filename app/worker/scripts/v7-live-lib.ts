/**
 * Shared helpers for the v7 live-proof scripts (v7-outsider.ts, v7-reckless.ts).
 * Keys are read from files, never logged. Every tx is appended to script/out/v7-live-txs.jsonl.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, keccak256, concat, pad, toHex, formatEther, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, "..", "..", "..");
export const SHARED = join(ROOT, "app", "shared");
export const OUT = join(ROOT, "script", "out");
mkdirSync(OUT, { recursive: true });

export const dep = JSON.parse(readFileSync(join(SHARED, "deployment-1301.json"), "utf8"));
const abi = (n: string) => JSON.parse(readFileSync(join(SHARED, "abi", `${n}.json`), "utf8")) as Abi;
export const vaultAbi = abi("HurdleVault");
export const factoryAbi = abi("HurdleVaultFactory");
export const hookAbi = abi("HurdleHook");
export const swapAbi = abi("PoolSwapTest");
export const erc20Abi = abi("MockERC20");
export const liquidityAbi = [
  {
    type: "function",
    name: "modifyLiquidity",
    stateMutability: "payable",
    inputs: [
      { name: "key", type: "tuple", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] },
      { name: "params", type: "tuple", components: [{ name: "tickLower", type: "int24" }, { name: "tickUpper", type: "int24" }, { name: "liquidityDelta", type: "int256" }, { name: "salt", type: "bytes32" }] },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [{ name: "delta", type: "int256" }],
  },
] as const;
export const managerAbi = [
  { type: "function", name: "extsload", stateMutability: "view", inputs: [{ name: "slot", type: "bytes32" }], outputs: [{ type: "bytes32" }] },
  {
    type: "function",
    name: "initialize",
    stateMutability: "nonpayable",
    inputs: [
      { name: "key", type: "tuple", components: [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }] },
      { name: "sqrtPriceX96", type: "uint160" },
    ],
    outputs: [{ type: "int24" }],
  },
] as const;

export const ZERO = "0x0000000000000000000000000000000000000000" as Address;
export const REHEARSE = process.env.REHEARSE === "1"; // anvil fork: time jumps instead of sleeping
export const RPC = process.env.RPC_URL || dep.rpc;
export const chain = defineChain({
  id: dep.chainId,
  name: "Unichain Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC] } },
});
export const pub = createPublicClient({ chain, transport: http(RPC, { retryCount: 3, retryDelay: 800, timeout: 30_000 }) });

const keyDir = process.env.KEY_DIR || "/home/bills/.config/hurdle";
export function account(name: string) {
  const k = readFileSync(join(keyDir, `${name}.key`), "utf8").trim();
  return privateKeyToAccount((k.startsWith("0x") ? k : `0x${k}`) as Hex);
}
export function wallet(name: string) {
  const acct = account(name);
  return { acct, client: createWalletClient({ account: acct, chain, transport: http(RPC, { retryCount: 3, retryDelay: 800, timeout: 30_000 }) }) };
}
export type W = ReturnType<typeof wallet>;

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const now = () => new Date().toISOString().replace("T", " ").slice(0, 19);
export const log = (...a: unknown[]) => console.log(`[${now()}]`, ...a);
export const lc = (a: string) => a.toLowerCase();

export async function chainTime(): Promise<number> {
  return Number((await pub.getBlock()).timestamp);
}

/** Wait until chain time >= ts. On an anvil rehearsal the clock is advanced instead. */
export async function waitUntil(ts: number, why: string) {
  if (REHEARSE) {
    const t = await chainTime();
    if (t < ts) {
      await pub.request({ method: "evm_setNextBlockTimestamp" as never, params: [toHex(ts)] as never });
      await pub.request({ method: "evm_mine" as never, params: [] as never });
    }
    return;
  }
  let t = await chainTime();
  let last = 0;
  while (t < ts) {
    if (Date.now() - last > 600_000) {
      log(`waiting ${ts - t}s for ${why}`);
      last = Date.now();
    }
    await sleep(Math.min(15_000, Math.max(1_000, (ts - t) * 1000 - 500)));
    t = await chainTime();
  }
}

/** Block timestamp; the load-balanced public RPC can lag a block behind a fresh receipt, so retry and fall back to the local clock. */
export async function blockTs(n: bigint): Promise<number> {
  for (let i = 0; i < 6; i++) {
    try {
      return Number((await pub.getBlock({ blockNumber: n })).timestamp);
    } catch {
      await sleep(1_000);
    }
  }
  return Math.floor(Date.now() / 1000);
}

export interface TxRec {
  label: string;
  vault?: string;
  from: string;
  hash: string;
  block: number;
  ts: number;
  ok: boolean;
}
const TXLOG = join(OUT, REHEARSE ? "v7-live-txs-rehearsal.jsonl" : "v7-live-txs.jsonl");
export const txlog = TXLOG;

/** Floor the deployer must keep (the budget the task set). */
export const DEPLOYER_FLOOR = 25_000_000_000_000_000n; // 0.025 ETH

/** Simulate, send with a 1.3x gas buffer, wait, record. Returns the receipt-based ok flag and hash. Throws when the simulation reverts. */
export async function send(
  w: W,
  label: string,
  req: { address: Address; abi: Abi | readonly unknown[]; functionName: string; args?: readonly unknown[]; value?: bigint },
  vault?: string,
): Promise<{ ok: boolean; hash: Hex }> {
  if (w.acct.address.toLowerCase() === deployerAddr().toLowerCase() && req.value) {
    const bal = await pub.getBalance({ address: w.acct.address });
    if (bal - req.value < DEPLOYER_FLOOR && !process.env.IGNORE_FLOOR) throw new Error(`budget guard: deployer ${formatEther(bal)} ETH minus ${formatEther(req.value)} would fall under 0.025 ETH`);
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const { request } = await pub.simulateContract({ account: w.acct, ...req } as never);
      let gas: bigint | undefined;
      try {
        gas = ((await pub.estimateContractGas({ account: w.acct, ...req } as never)) * 13n) / 10n;
      } catch {
        gas = undefined;
      }
      const gp = await pub.getGasPrice();
      const hash = await w.client.writeContract({ ...(request as object), ...(gas ? { gas } : {}), maxFeePerGas: gp * 3n, maxPriorityFeePerGas: gp } as never);
      const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
      const ts = await blockTs(rc.blockNumber);
      const ok = rc.status === "success";
      const rec: TxRec = { label, vault, from: w.acct.address, hash, block: Number(rc.blockNumber), ts, ok };
      appendFileSync(TXLOG, JSON.stringify(rec) + "\n");
      log(`${ok ? "ok " : "REVERTED "}${label} ${hash}`);
      return { ok, hash };
    } catch (e) {
      lastErr = e;
      // a lagging load-balanced RPC can show stale state: retry the simulation a few times
      if (attempt < 3) await sleep(2_500);
    }
  }
  throw lastErr;
}

/** Plain ETH transfer, recorded like any other tx. */
export async function sendEth(w: W, label: string, to: Address, value: bigint) {
  const gp = await pub.getGasPrice();
  const hash = await w.client.sendTransaction({ to, value, maxFeePerGas: gp * 3n, maxPriorityFeePerGas: gp } as never);
  const rc = await pub.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const ts = await blockTs(rc.blockNumber);
  appendFileSync(TXLOG, JSON.stringify({ label, from: w.acct.address, hash, block: Number(rc.blockNumber), ts, ok: rc.status === "success" } satisfies TxRec) + "\n");
  log(`ok ${label} ${hash}`);
  return hash;
}

let _deployer: Address | null = null;
export function deployerAddr(): Address {
  if (!_deployer) _deployer = account("deployer").address;
  return _deployer;
}

export function loadState<T>(file: string, init: T): T {
  const p = join(OUT, REHEARSE ? file.replace(".json", "-rehearsal.json") : file);
  return existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : init;
}
export function saveState(file: string, s: unknown) {
  writeFileSync(join(OUT, REHEARSE ? file.replace(".json", "-rehearsal.json") : file), JSON.stringify(s, null, 2));
}

export const read = <T,>(address: Address, abi: Abi | readonly unknown[], functionName: string, args: unknown[] = []) =>
  pub.readContract({ address, abi, functionName, args } as never) as Promise<T>;

export function poolStateSlot(poolId: Hex): Hex {
  return keccak256(concat([poolId, pad(toHex(6n), { size: 32 })]));
}
export async function slot0(poolId: Hex) {
  const raw = await pub.readContract({ address: dep.poolManager, abi: managerAbi, functionName: "extsload", args: [poolStateSlot(poolId)] });
  const v = BigInt(raw);
  let tick = Number((v >> 160n) & 0xffffffn);
  if (tick >= 0x800000) tick -= 0x1000000;
  return { sqrtPriceX96: v & ((1n << 160n) - 1n), tick };
}
export function poolIdOf(key: { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string }): Hex {
  const w = (a: string) => pad(a as Hex, { size: 32 });
  const i = (n: number) => pad(toHex(BigInt.asUintN(256, BigInt(n))), { size: 32 });
  return keccak256(concat([w(key.currency0), w(key.currency1), i(key.fee), i(key.tickSpacing), w(key.hooks)]));
}
