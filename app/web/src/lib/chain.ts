import { concat, defineChain, encodeAbiParameters, keccak256, pad, toHex, type Address, type Hex } from "viem";
import { deployment } from "@/shared/deployment";

export const D = deployment;
export const CHAIN_ID = deployment.chainId;
export const RPC_URL = deployment.rpc;
export const EXPLORER = deployment.explorer.replace(/\/$/, "");

export const unichainSepolia = defineChain({
  id: deployment.chainId,
  name: "Unichain Sepolia",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [deployment.rpc] } },
  blockExplorers: { default: { name: "Uniscan", url: EXPLORER } },
  contracts: { multicall3: { address: "0xcA11bde05977b3631167028862bE2a173976CA11" } },
  testnet: true,
});

export const ADDR = {
  hook: deployment.hook as Address,
  factory: deployment.factory as Address,
  patient: deployment.patientVault as Address,
  chaser: deployment.chaserVault as Address,
  reckless: deployment.recklessVault as Address,
  usdc: deployment.mUSDC as Address,
  weth: deployment.mWETH as Address,
  token0: deployment.currency0 as Address,
  token1: deployment.currency1 as Address,
  swapRouter: deployment.swapRouter as Address,
  liquidityRouter: deployment.liquidityRouter as Address,
  poolManager: deployment.poolManager as Address,
};

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const tokenInfo = (a: Address, usdc: string) =>
  same(a, usdc) ? ({ address: a, symbol: "mUSDC", decimals: 6 } as const) : ({ address: a, symbol: "mWETH", decimals: 18 } as const);

/** Token order comes from the deployment (v5: currency0 = mWETH, v4: currency0 = mUSDC), never assumed. */
export const WETH_IS_0 = same(deployment.mWETH, deployment.currency0);
export const TOKENS = {
  token0: tokenInfo(ADDR.token0, deployment.mUSDC),
  token1: tokenInfo(ADDR.token1, deployment.mUSDC),
};
/** The bond / NAV / par unit is the vault's token1. */
export const BOND = TOKENS.token1;
export const BOND_IS_WETH = BOND.symbol === "mWETH";
/** Of the two pool tokens: the one that is mUSDC / mWETH. */
export const USDC_TOKEN = WETH_IS_0 ? TOKENS.token1 : TOKENS.token0;
export const WETH_TOKEN = WETH_IS_0 ? TOKENS.token0 : TOKENS.token1;

/** v7 native ETH / mUSDC pool (currency0 = address(0)); vaults on it take ETH as msg.value. Empty when v7 is not deployed. */
export const NATIVE_POOL_ID: string = ((deployment as { v7?: { nativePoolId?: string } }).v7?.nativePoolId ?? "").toLowerCase();
/** v7 Reckless lives on a second native ETH / mUSDC pool (fee 3000) that no bot trades, so a scripted move can fire it. */
export const RECKLESS_POOL_ID: string = ((deployment as { v7?: { recklessPoolId?: string } }).v7?.recklessPoolId ?? "").toLowerCase();
export const isNativeVaultPool = (poolId: string | null | undefined) => {
  const p = (poolId ?? "").toLowerCase();
  return Boolean(p) && (p === NATIVE_POOL_ID || p === RECKLESS_POOL_ID);
};

export const POOL_KEY = {
  currency0: ADDR.token0,
  currency1: ADDR.token1,
  fee: deployment.fee,
  tickSpacing: deployment.tickSpacing,
  hooks: ADDR.hook,
} as const;

const poolIdOf = (c0: Address, c1: Address, fee: number, spacing: number, hooks: Address): Hex =>
  keccak256(
    encodeAbiParameters(
      [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }],
      [c0, c1, fee, spacing, hooks],
    ),
  );

export const POOL_ID: Hex = poolIdOf(POOL_KEY.currency0, POOL_KEY.currency1, POOL_KEY.fee, POOL_KEY.tickSpacing, POOL_KEY.hooks);

/** v4-core StateLibrary: pools mapping at slot 6. */
export function poolStateSlot(poolId: Hex = POOL_ID): Hex {
  return keccak256(concat([poolId, pad(toHex(6n), { size: 32 })]));
}

/** Earlier deployment (v4): read-only, kept as the fire showcase (Reckless v4 was fired on-chain). */
export const LEGACY = deployment.legacy;
const LEGACY_VER = (LEGACY as { version?: string }).version ?? "v5";
export const LEGACY_VAULTS = [LEGACY.patientVault, LEGACY.chaserVault, LEGACY.recklessVault].map((a) => a.toLowerCase());

/** A pool and the hook that holds its TWAP. legacy vaults live on their own pool (old hook, old mocks, opposite token order), not the current one. */
export type PoolRef = { poolId: Hex; hook: Address; wethIs0: boolean };
export const V4_POOL: PoolRef = { poolId: POOL_ID, hook: ADDR.hook, wethIs0: WETH_IS_0 };
export const LEGACY_POOL: PoolRef = {
  poolId: poolIdOf(LEGACY.currency0 as Address, LEGACY.currency1 as Address, deployment.fee, deployment.tickSpacing, LEGACY.hook as Address),
  hook: LEGACY.hook as Address,
  wethIs0: same(LEGACY.mWETH, LEGACY.currency0),
};
/** v7 (optional): a second factory on the same hook, and vaults on a native ETH / mUSDC pool next to the v6 pool. */
const V7 = (deployment as { v7?: { factory: string; nativePoolId: string; nativePatientVault: string; nativeChaserVault: string; recklessVault?: string } }).v7;
/** v8 (optional): concentration-neutral carry, a third factory on the same hook and pool. Its vaults pay carry only above their own lazy twin. */
const V8 = (deployment as { v8?: { factory: string; anchorVault: string } }).v8;
/** v9 (optional): exact par, a depth check and a floor premium. Its factory and its BackedCuratorFactory both create v9 vaults. */
const V9 = (deployment as { v9?: { factory: string; backedFactory?: string; backedStartBlock?: number; demoVault?: string } }).v9;
export const V9_FACTORY = V9?.factory as Address | undefined;
/** v10 (optional): the twin is credited only the fees its range earned. Same ABIs and the same create flow as v9; it is the current version when deployed. */
const V10 = (deployment as { v10?: { factory: string; backedFactory?: string; backedStartBlock?: number; demoVault?: string } }).v10;
export const V10_FACTORY = V10?.factory as Address | undefined;
/** The demo vault of the current version: listed first. */
export const DEMO_VAULT = (V10?.demoVault ?? V9?.demoVault)?.toLowerCase();
export const FACTORIES: Address[] = [ADDR.factory, ...(V7 ? [V7.factory as Address] : []), ...(V8 ? [V8.factory as Address] : []), ...(V9 ? [V9.factory as Address] : []), ...(V10 ? [V10.factory as Address] : [])];
export const V8_FACTORY = V8?.factory as Address | undefined;
/**
 * The factory new vaults are created on: v8 when it is deployed, else v7. (Keeps its old name so the create flow, which
 * another change owns, needs no edit; follow-up: rename to CREATE_FACTORY there. Use FACTORIES / factoryOf to look a vault up.)
 */
export const V7_FACTORY = (V10?.factory ?? V9?.factory ?? V8?.factory ?? V7?.factory) as Address | undefined;
/** The v7 factory itself, for isVault lookups of vaults made on it. */
export const V7_ONLY_FACTORY = V7?.factory as Address | undefined;
/** BackedCuratorFactory ("Let others back this vault"); absent until deployed. Its vaults come from the v8 factory. */
/** Block the BackedCuratorFactory was deployed at: hBACK logs start no earlier. */
/** Earliest of the v8 (current) and v7 (`backedV7`) BackedCuratorFactory blocks, so hBACK logs of old backed vaults still count. */
const BACKED_STARTS = [V10?.backedStartBlock, V9?.backedStartBlock, (deployment as { backed?: { startBlock?: number } }).backed?.startBlock, (deployment as { backedV7?: { startBlock?: number } }).backedV7?.startBlock].filter((n): n is number => typeof n === "number");
export const BACKED_START_BLOCK: number = BACKED_STARTS.length ? Math.min(...BACKED_STARTS) : 0;
/** The factory new backed vaults are created on (its BackedCurators create through the v8 vault factory). Old backed vaults (backedV7) are detected by `curator.vault() == vault`, so they need no factory entry. */
export const BACKED_FACTORY = (V10?.backedFactory ?? V9?.backedFactory ?? (deployment as { backed?: { factory?: string } }).backed?.factory) as Address | undefined;
/** True when new vaults are made on v9 or v10 (they take a floor premium; both share the v9 create ABIs). */
export const CREATE_IS_V9 = Boolean(V10 ?? V9);
const NATIVE_VAULTS = V7 ? [V7.nativePatientVault, V7.nativeChaserVault].map((a) => a.toLowerCase()) : [];
/** ETH is currency0 like mWETH in the v6 pool, so the price orientation (wethIs0) is the same. */
export const NATIVE_POOL: PoolRef = { poolId: (V7?.nativePoolId ?? POOL_ID) as Hex, hook: ADDR.hook, wethIs0: true };
const RECKLESS_VAULT = V7?.recklessVault?.toLowerCase();
export const RECKLESS_POOL: PoolRef = { poolId: (RECKLESS_POOL_ID || NATIVE_POOL.poolId) as Hex, hook: ADDR.hook, wethIs0: true };
export const poolRefFor = (vault: string): PoolRef =>
  LEGACY_VAULTS.includes(vault.toLowerCase())
    ? LEGACY_POOL
    : RECKLESS_VAULT && vault.toLowerCase() === RECKLESS_VAULT
      ? RECKLESS_POOL
      : NATIVE_VAULTS.includes(vault.toLowerCase())
        ? NATIVE_POOL
        : V4_POOL;
/** The factory that created `vault` (and answers isVault). */
export const factoryOf = (vault: string): Address =>
  LEGACY_VAULTS.includes(vault.toLowerCase())
    ? (LEGACY.factory as Address)
    : V8 && vault.toLowerCase() === V8.anchorVault.toLowerCase()
      ? (V8.factory as Address)
      : V7 && V7Vaults().includes(vault.toLowerCase())
        ? (V7.factory as Address)
        : ADDR.factory;
function V7Vaults(): string[] {
  const v = V7 as unknown as Record<string, string> | undefined;
  return v ? [v.erc20PatientVault, v.erc20ChaserVault, v.nativePatientVault, v.nativeChaserVault, v.recklessVault].filter(Boolean).map((a) => a.toLowerCase()) : [];
}

/** Throwaway vaults from manual app testing (Dec 1-2): kept onchain (vaults cannot be deleted), left out of every list. */
export const HIDDEN_VAULTS = new Set([
  "0xa609f7a11b15ee12a5fcfb516fa1c9c4b31bc1eb",
  "0xeccf19f7a1130fefa49df36899dbdf288b6aa0e8",
  "0x30fdc6d8e1205be1179e0ff6dac9db3cb4e3d72e",
  "0xea161fb288e800305fb4ecb13b1f626d7e2e2ebf",
  "0xe6cdaf7292eb73eae51e54562eb4000380274a66",
]);

export const KNOWN_LABELS: Record<string, { name: string; note: string }> = {
  [deployment.patientVault.toLowerCase()]: { name: "Patient", note: "±10% wide range, re-centered by the demo bot near its edges" },
  [deployment.chaserVault.toLowerCase()]: { name: "Chaser", note: "±2% range, re-centered by the demo bot" },
  [deployment.recklessVault.toLowerCase()]: { name: "Reckless", note: "±1% range, 2.5% bond, built to get fired" },
  ...Object.fromEntries(
    (
      [
        ["erc20PatientVault", "Patient (v7)", "±10% range, mWETH/mUSDC, ERC20 shares"],
        ["erc20ChaserVault", "Chaser (v7)", "±2% range, mWETH/mUSDC, ERC20 shares"],
        ["nativePatientVault", "Patient (ETH)", "±10% range, native ETH / mUSDC pool: deposit ETH directly"],
        ["nativeChaserVault", "Chaser (ETH)", "±2% range, native ETH / mUSDC pool: deposit ETH directly"],
        ["recklessVault", "Reckless (ETH, v7)", "±1% range, 2.5% bond, own native ETH / mUSDC pool, built to get fired"],
      ] as const
    )
      .filter(([k]) => (V7 as unknown as Record<string, string> | undefined)?.[k])
      .map(([k, name, note]) => [(V7 as unknown as Record<string, string>)[k].toLowerCase(), { name, note }]),
  ),
  ...(V8 ? { [V8.anchorVault.toLowerCase()]: { name: "Anchor (v8)", note: "static ±1.2% range, mWETH/mUSDC: leverage alone earns no carry" } } : {}),
  [LEGACY.patientVault.toLowerCase()]: { name: `Patient (${LEGACY_VER})`, note: "±10% range, read-only since v6" },
  [LEGACY.chaserVault.toLowerCase()]: { name: `Chaser (${LEGACY_VER})`, note: "±2% range, read-only since v6" },
  [LEGACY.recklessVault.toLowerCase()]: { name: `Reckless (${LEGACY_VER})`, note: "±1% range, fired on-chain 2026-11-26 15:58 UTC" },
};

export const txUrl = (h: string) => `${EXPLORER}/tx/${h}`;
export const addrUrl = (a: string) => `${EXPLORER}/address/${a}`;
export const blockUrl = (b: number | string) => `${EXPLORER}/block/${b}`;

export const MIN_SQRT_PRICE = 4295128739n;
export const MAX_SQRT_PRICE = 1461446703485210103287273052203988822378723970342n;
export const MIN_TICK = -887272;
export const MAX_TICK = 887272;
export const minUsableTick = (s = deployment.tickSpacing) => Math.ceil(MIN_TICK / s) * s;
export const maxUsableTick = (s = deployment.tickSpacing) => Math.floor(MAX_TICK / s) * s;

export const DEPOSIT_WINDOW = 300;
export const MAX_REBALANCES = 4;
export const SETTLER_BOUNTY_BPS = 500;
export const REBALANCE_TWAP_WINDOW = 600;
