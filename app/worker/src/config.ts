import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Abi, Address, Hex } from "viem";

const here = dirname(fileURLToPath(import.meta.url));

/** app/shared is found next to the worker (monorepo), or copied into ./shared by `npm run build`. */
function findShared(): string {
  const candidates = [
    process.env.SHARED_DIR,
    join(here, "..", "shared"),
    join(here, "..", "..", "shared"),
    join(here, "..", "..", "..", "shared"),
  ].filter(Boolean) as string[];
  for (const c of candidates) if (existsSync(join(c, "deployment-1301.json"))) return c;
  throw new Error(`app/shared not found (tried ${candidates.join(", ")})`);
}

export const SHARED = findShared();
export const WORKER_DIR = existsSync(join(here, "..", "schema.sql")) ? join(here, "..") : join(here, "..", "..");

export interface Deployment {
  chainId: number;
  hook: Address;
  factory: Address;
  patientVault: Address;
  chaserVault: Address;
  recklessVault: Address;
  /**
   * v7 (native ETH + ERC20 shares): its own factory on the same hook and mocks, a native ETH/mUSDC pool next to the
   * v6 pool, and four vaults. Optional: without it the worker runs v6 only.
   */
  v7?: {
    factory: Address;
    factoryStartBlock: number;
    nativePoolId: string;
    erc20PatientVault: Address;
    erc20ChaserVault: Address;
    nativePatientVault: Address;
    nativeChaserVault: Address;
    /** v7 Reckless (fired on purpose): on its own native ETH / mUSDC pool (fee 3000) that no bot trades. Never in v7Vaults(): the curator bot must not manage it. */
    recklessVault?: Address;
    recklessPoolId?: string;
  };
  /**
   * v8 (concentration-neutral carry): its own factory on the same hook, mocks and mWETH/mUSDC pool. Vaults made on it pay
   * carry only above max(par, lazy twin). The anchor vault is a static +-120 tick demo: nothing re-ranges it, so no bot
   * manages it (it is not in v7Vaults()); the keeper settles it like any vault the indexer finds. Optional.
   */
  v8?: {
    factory: Address;
    factoryStartBlock: number;
    vaultCode0: Address;
    vaultCode1: Address;
    codeHash: string;
    anchorVault: Address;
  };
  /** v9 (exact par, floor premium): its own factory on the same hook and pool, plus a BackedCuratorFactory that makes v9 vaults. Optional. */
  v9?: {
    factory: Address;
    factoryStartBlock: number;
    backedFactory?: Address;
    demoVault?: Address;
  };
  /** v10 (twin credited its in-range fees): its own factory on the same hook and pool, plus a BackedCuratorFactory that makes v10 vaults. Same ABIs as v9. Optional. */
  v10?: {
    factory: Address;
    factoryStartBlock: number;
    backedFactory?: Address;
    demoVault?: Address;
  };
  /** ParHistory (par as a public oracle): the keeper checkpoints the v6 and native pools through pokeMany. Optional. */
  parHistory?: Address;
  /** Earlier deployment (v5), read-only: the worker never keeps it. */
  legacy?: { factory: Address; patientVault: Address; chaserVault: Address; recklessVault?: Address; factoryStartBlock: number };
  mUSDC: Address;
  mWETH: Address;
  currency0: Address;
  currency1: Address;
  fee: number;
  tickSpacing: number;
  swapRouter: Address;
  liquidityRouter: Address;
  poolManager: Address;
  factoryStartBlock: number;
  rpc: string;
  explorer: string;
  /** Optional: tick the keeper arbitrage holds spot to for this pool (before the stored / TWAP default). */
  keeperTargetTick?: number;
}

export const deployment: Deployment = JSON.parse(readFileSync(join(SHARED, "deployment-1301.json"), "utf8"));

const abi = (n: string) => JSON.parse(readFileSync(join(SHARED, "abi", `${n}.json`), "utf8")) as Abi;
export const vaultAbi = abi("HurdleVault");
export const factoryAbi = abi("HurdleVaultFactory");
export const hookAbi = abi("HurdleHook");
export const parHistoryAbi = abi("ParHistory");
export const swapTestAbi = abi("PoolSwapTest");
export const erc20Abi = abi("MockERC20");

const num = (v: string | undefined, d: number) => {
  const n = v === undefined || v === "" ? NaN : Number(v);
  return Number.isFinite(n) ? n : d;
};

export const env = {
  databaseUrl: process.env.DATABASE_URL,
  rpcUrl: process.env.RPC_URL || deployment.rpc,
  port: num(process.env.PORT, 8080),
  confirmations: num(process.env.CONFIRMATIONS, 3),
  chunk: Math.min(1000, num(process.env.LOG_CHUNK, 1000)),
  pollMs: num(process.env.POLL_SECONDS, 6) * 1000,
  snapshotMs: num(process.env.SNAPSHOT_SECONDS, 120) * 1000,
  keeperMs: num(process.env.KEEPER_INTERVAL_SECONDS, 600) * 1000,
  /** Never logged. Accepts with or without 0x. */
  keeperKey: normalizeKey(process.env.KEEPER_PRIVATE_KEY, "KEEPER_PRIVATE_KEY"),
  curatorKey: normalizeKey(process.env.CURATOR_PRIVATE_KEY, "CURATOR_PRIVATE_KEY"),
  curatorMs: num(process.env.CURATOR_INTERVAL_SECONDS, 600) * 1000,
  /** Cheap deficit check (repay) cadence; must beat the 300 s deposit window. */
  curatorFastMs: num(process.env.CURATOR_FAST_SECONDS, 60) * 1000,
  /** /healthz warns when a managed vault has been out of range this long. */
  outOfRangeWarnMs: num(process.env.OUT_OF_RANGE_WARN_SECONDS, 30 * 60) * 1000,
  /** Keeper arbitrageur: reference tick to hold spot to. Unset: the value stored last run, else the 1 h TWAP at startup. */
  targetTick: process.env.TARGET_TICK === undefined || process.env.TARGET_TICK === "" ? null : Math.trunc(num(process.env.TARGET_TICK, NaN)),
  /** Spot is swapped back toward the target when it is further than this many ticks away. */
  arbThresholdTicks: num(process.env.ARB_THRESHOLD_TICKS, 20),
  /** Max ticks one keeper run moves spot back (bounds the swap size and the price shock per run). */
  arbMaxTicks: num(process.env.ARB_MAX_TICKS, 150),
  /**
   * Synthetic volume: size of each round trip's first leg, in whole mWETH (default 2 ~ $5.7k per leg). On the v6 pool
   * (~1.07e17 liquidity at spot) 2 mWETH moves price ~20 ticks, so a +-2% demo vault earns about 3 bp of NAV per hour.
   */
  roundTripWeth: num(process.env.ROUNDTRIP_WETH, 2),
  /** Price limit of the round trip's first leg, in ticks from spot (must be wide enough to fill roundTripWeth). */
  roundTripTicks: num(process.env.ROUNDTRIP_TICKS, 25),
  /** Native ETH/mUSDC pool (v7): size of each round trip's first leg in whole ETH (pool depth is about 0.02 ETH). */
  nativeRoundTripEth: num(process.env.NATIVE_ROUNDTRIP_ETH, 0.0005),
  /** Native pool: most ETH one arbitrage sell may put in (the price limit usually stops it first). */
  nativeArbMaxEth: num(process.env.NATIVE_ARB_MAX_ETH, 0.003),
  /** Wallets under this many ETH are flagged lowBalance in /healthz. */
  lowBalanceWei: BigInt(process.env.LOW_BALANCE_WEI ?? "2000000000000000"), // 0.002 ETH
};

function normalizeKey(k: string | undefined, name: string): Hex | undefined {
  if (!k) return undefined;
  const t = k.trim();
  const h = (t.startsWith("0x") ? t : `0x${t}`) as Hex;
  if (!/^0x[0-9a-fA-F]{64}$/.test(h)) {
    console.error(`${name} is set but is not a 32-byte hex key; disabled`);
    return undefined;
  }
  return h;
}

/** Every vault of the v7 deployment (empty when the deployment has none). Lowercase. */
export const v7Vaults = (): string[] =>
  deployment.v7
    ? [deployment.v7.erc20PatientVault, deployment.v7.erc20ChaserVault, deployment.v7.nativePatientVault, deployment.v7.nativeChaserVault].map((a) => a.toLowerCase())
    : [];
/** Factories the indexer follows: v6 and, when deployed, v7, v8, v9 and v10. */
export const factories = (): Address[] => [
  deployment.factory,
  ...(deployment.v7 ? [deployment.v7.factory] : []),
  ...(deployment.v8 ? [deployment.v8.factory] : []),
  ...(deployment.v9 ? [deployment.v9.factory] : []),
  ...(deployment.v10 ? [deployment.v10.factory] : []),
];
