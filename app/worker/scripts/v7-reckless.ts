/**
 * v7 "Reckless" firing, unattended. Run: `cd app/worker && npx tsx scripts/v7-reckless.ts` (REHEARSE=1 against an anvil fork).
 *
 * Why its own pool: the Render keeper arbitrages the shared native and v6 pools back to a fixed target tick every 10 minutes, which would undo a
 * scripted price move before the settle, and a move on the shared native pool would also hit the live native Patient and Chaser. So this
 * script opens a third pool on the same v6 hook (native ETH / mUSDC, fee 3000, spacing 10), which no bot trades, and puts one aggressive vault on it.
 *
 * Steps (resumable through script/out/v7-reckless-state.json):
 *   1. initialize the pool at the native pool's price, add full-range depth;
 *   2. wait for the hook's 10 minute TWAP history;
 *   3. v7 factory.create, postBond (2.5% of NAV, floor 2%), firstDeposit (ETH), rebalance to +-100 ticks (about +-1%);
 *   4. 15 minutes into the epoch, buy ETH with mUSDC to move spot +600 ticks (about +6%), out of range, and let nobody trade it back;
 *   5. at the epoch end the Render keeper settles it (the script settles after 120 s if the keeper has not): par is missed, the bond pays, the curator is fired
 *      and the vault is parked full range (the keeper, or this script, steps rebalance(0,0) until AlreadyParked);
 *   6. one epoch after the fire the curator calls reclaimBond.
 */
import { decodeEventLog, formatEther, parseEther, type Address, type Hex } from "viem";
import { getSqrtPriceAtTick } from "../src/tickmath.js";
import { chainTime, dep, deployerAddr, erc20Abi, factoryAbi, hookAbi, lc, liquidityAbi, loadState, log, managerAbi, poolIdOf, pub, read, REHEARSE, saveState, send, sleep, slot0, swapAbi, vaultAbi, waitUntil, wallet, ZERO } from "./v7-live-lib.js";

const STATE = "v7-reckless-state.json";
const FEE = 3000;
const SPACING = 10;
const HALF = 100; // +-100 ticks = +-1%
const POOL_ETH = parseEther("0.0015");
const DEPOSIT_ETH = parseEther("0.00001");
const BOND_OF_A1_BPS = 495n; // bond = 4.95% of the mUSDC leg = about 2.5% of NAV (a1 carries 2% slack)
const MOVE_AFTER = 900; // seconds into the epoch
const MOVE_TICKS = 600;
const KEEPER_GRACE = 120;

type State = {
  phase: "new" | "initialized" | "created" | "moved" | "settled" | "parked" | "reclaimed";
  poolId?: Hex;
  initTs?: number;
  vault?: Address;
  createBlock?: number;
  moves?: number;
  startTick?: number;
  firedAt?: number;
  events?: { name: string; tx: string; block: number; args?: unknown }[];
};
const st = loadState<State>(STATE, { phase: "new" });
const save = () => saveState(STATE, st);

const cur = wallet("deployer");
const key = { currency0: ZERO, currency1: dep.mUSDC as Address, fee: FEE, tickSpacing: SPACING, hooks: dep.hook as Address };
const poolId = poolIdOf(key);
const nativePool = dep.v7.nativePoolId as Hex;

async function ensureApproval(token: Address, spender: Address) {
  const a = await read<bigint>(token, erc20Abi, "allowance", [cur.acct.address, spender]);
  if (a < 2n ** 200n) await send(cur, `approve ${spender === dep.liquidityRouter ? "liquidity router" : spender === dep.swapRouter ? "swap router" : "vault"}`, { address: token, abi: erc20Abi, functionName: "approve", args: [spender, 2n ** 256n - 1n] }, st.vault);
}

async function ensureMusdc(min: bigint) {
  const bal = await read<bigint>(dep.mUSDC, erc20Abi, "balanceOf", [cur.acct.address]);
  if (bal < min) await send(cur, "curator faucet mint mUSDC", { address: dep.mUSDC, abi: erc20Abi, functionName: "mint", args: [cur.acct.address, min * 2n] });
}

async function stepInit() {
  const s0 = await slot0(poolId);
  const { sqrtPriceX96: sqrtP } = await slot0(nativePool);
  if (s0.sqrtPriceX96 === 0n) {
    await send(cur, "initialize Reckless pool (native ETH / mUSDC, fee 3000, v6 hook)", { address: dep.poolManager, abi: managerAbi, functionName: "initialize", args: [key, sqrtP] });
  }
  st.initTs = (await pub.getBlock()).timestamp as unknown as number;
  st.initTs = Number(st.initTs);
  const L = (POOL_ETH * sqrtP) / (1n << 96n);
  await ensureMusdc(10_000_000n);
  await ensureApproval(dep.mUSDC, dep.liquidityRouter);
  await send(cur, "add full-range depth to the Reckless pool (0.0015 ETH + mUSDC)", {
    address: dep.liquidityRouter,
    abi: liquidityAbi,
    functionName: "modifyLiquidity",
    args: [key, { tickLower: -887270, tickUpper: 887270, liquidityDelta: L, salt: ("0x" + "00".repeat(32)) as Hex }, "0x"],
    value: (POOL_ETH * 11n) / 10n,
  });
  st.poolId = poolId;
  st.phase = "initialized";
  save();
}

async function stepCreate() {
  // hook TWAP history: twapTick reverts until the pool is 10 minutes old
  for (;;) {
    try {
      await read(dep.hook, hookAbi, "twapTick", [poolId]);
      break;
    } catch {
      if (REHEARSE) await waitUntil((st.initTs ?? 0) + 601, "TWAP history");
      else await sleep(20_000);
    }
  }
  const { sqrtPriceX96: sqrtP, tick } = await slot0(poolId);
  const a0 = DEPOSIT_ETH;
  const a1 = ((((a0 * sqrtP) >> 96n) * sqrtP) >> 96n) * 102n / 100n;
  const created = await send(cur, "factory.create: Reckless vault (v7 factory, carry 20%, min bond 2%, epoch 1h)", {
    address: dep.v7.factory,
    abi: factoryAbi,
    functionName: "create",
    args: [key, 2000, 200, 50, 3600],
  });
  const rc = await pub.getTransactionReceipt({ hash: created.hash });
  let vault: Address | undefined;
  for (const l of rc.logs) {
    try {
      const d = decodeEventLog({ abi: factoryAbi, data: l.data, topics: l.topics });
      if (d.eventName === "VaultCreated") vault = (d.args as { vault: Address }).vault;
    } catch {
      /* not a factory event */
    }
  }
  if (!vault) throw new Error("VaultCreated not found");
  st.vault = vault;
  st.createBlock = Number(rc.blockNumber);
  save();
  log(`Reckless vault ${vault}`);
  await ensureMusdc(a1 * 2n);
  await ensureApproval(dep.mUSDC, vault);
  await send(cur, "postBond (about 2.5% of NAV)", { address: vault, abi: vaultAbi, functionName: "postBond", args: [(a1 * BOND_OF_A1_BPS) / 10_000n] }, vault);
  await send(cur, "firstDeposit 0.00001 ETH (shares to the demo depositor)", { address: vault, abi: vaultAbi, functionName: "firstDeposit", args: [a0, a1, dep.depositor], value: a0 }, vault);
  const mid = Math.floor(tick / SPACING) * SPACING;
  await send(cur, `rebalance to [${mid - HALF}, ${mid + HALF}] (about +-1%)`, { address: vault, abi: vaultAbi, functionName: "rebalance", args: [mid - HALF, mid + HALF] }, vault);
  st.startTick = tick;
  st.moves = 0;
  st.phase = "created";
  save();
}

const epochOf = async () => ({
  start: Number(await read<bigint>(st.vault!, vaultAbi, "epochStart")),
  secs: Number(await read<number>(st.vault!, vaultAbi, "epochSeconds")),
});

async function stepMove() {
  const v = st.vault!;
  const { start } = await epochOf();
  await waitUntil(start + MOVE_AFTER, "the scripted move");
  const { tick } = await slot0(poolId);
  const target = tick + MOVE_TICKS * (st.moves ? 1 : 1);
  await ensureMusdc(50_000_000n);
  await ensureApproval(dep.mUSDC, dep.swapRouter);
  await send(
    cur,
    `scripted swap: buy ETH with mUSDC, spot ${tick} -> ${target} (out of the vault's range)`,
    {
      address: dep.swapRouter,
      abi: swapAbi,
      functionName: "swap",
      args: [key, { zeroForOne: false, amountSpecified: -(10n ** 30n), sqrtPriceLimitX96: getSqrtPriceAtTick(target) }, { takeClaims: false, settleUsingBurn: false }, "0x"],
    },
    v,
  );
  const after = await slot0(poolId);
  log(`spot now ${after.tick} (was ${tick})`);
  st.moves = (st.moves ?? 0) + 1;
  st.phase = "moved";
  save();
}

async function stepSettle() {
  const v = st.vault!;
  const { start, secs } = await epochOf();
  await waitUntil(start + secs, "the epoch end");
  const end = start + secs;
  for (;;) {
    const e = await epochOf();
    if (e.start !== start) {
      log("epoch rolled: settled (by the keeper bot)");
      break;
    }
    if ((await chainTime()) >= end + KEEPER_GRACE || REHEARSE) {
      try {
        await send(cur, "settle (script fallback: the keeper had not settled yet)", { address: v, abi: vaultAbi, functionName: "settle" }, v);
        break;
      } catch (e2) {
        log(`settle not possible yet: ${String(e2).split("\n")[0].slice(0, 160)}`);
        if (REHEARSE) throw e2;
      }
    }
    await sleep(8_000);
  }
  st.phase = "settled";
  save();
}

const isFired = () => read<boolean>(st.vault!, vaultAbi, "fired");

async function parked(): Promise<boolean> {
  try {
    await pub.simulateContract({ account: cur.acct, address: st.vault!, abi: vaultAbi, functionName: "rebalance", args: [0, 0] } as never);
    return false;
  } catch (e) {
    return String(e).includes("AlreadyParked");
  }
}

async function stepPark() {
  const v = st.vault!;
  // Each park step swaps only inside a band around the 10-minute TWAP, which follows the pool's price with a lag, so a thin pool needs steps
  // spaced in time: one about every minute (the Render keeper steps it too; a duplicate simply finds AlreadyParked or a moved state).
  for (let i = 0; i < 240; i++) {
    if (await parked()) break;
    if (!REHEARSE && i < 2) {
      await sleep(30_000);
      continue;
    }
    try {
      await send(cur, "park step: rebalance(0,0)", { address: v, abi: vaultAbi, functionName: "rebalance", args: [0, 0] }, v);
    } catch (e) {
      log(`park step failed: ${String(e).split("\n")[0].slice(0, 160)}`);
    }
    if (REHEARSE) await waitUntil((await chainTime()) + 61, "next park step");
    else await sleep(60_000);
  }
  if (!(await parked())) log("WARNING: not parked after 240 steps");
  st.firedAt = Number(await read<bigint>(v, vaultAbi, "firedAt"));
  st.phase = "parked";
  save();
}

async function stepReclaim() {
  const v = st.vault!;
  await waitUntil(st.firedAt! + 3600 + 5, "one epoch after the fire");
  // let the keeper roll the epoch first, so reclaimBond does not need to settle
  for (let i = 0; i < 6; i++) {
    try {
      await send(cur, "reclaimBond (the fired curator takes back what is left of the bond)", { address: v, abi: vaultAbi, functionName: "reclaimBond" }, v);
      break;
    } catch (e) {
      log(`reclaimBond: ${String(e).split("\n")[0].slice(0, 200)}`);
      await sleep(15_000);
    }
  }
  st.phase = "reclaimed";
  save();
}

async function collectEvents() {
  const v = st.vault!;
  const head = await pub.getBlockNumber();
  const logs = [];
  for (let from = BigInt(st.createBlock!); from <= head; from += 1000n) {
    const to = from + 999n < head ? from + 999n : head;
    logs.push(...(await pub.getLogs({ address: v, fromBlock: from, toBlock: to })));
  }
  st.events = [];
  for (const l of logs) {
    try {
      const d = decodeEventLog({ abi: vaultAbi, data: l.data, topics: l.topics });
      if (["Transfer", "Approval"].includes(String(d.eventName))) continue;
      st.events.push({ name: String(d.eventName), tx: l.transactionHash!, block: Number(l.blockNumber), args: JSON.parse(JSON.stringify(d.args, (_, x) => (typeof x === "bigint" ? x.toString() : x))) });
    } catch {
      /* ignore */
    }
  }
  save();
}

log(`deployer ${formatEther(await pub.getBalance({ address: deployerAddr() }))} ETH; Reckless pool ${poolId}; phase ${st.phase}`);
if (st.phase === "new") await stepInit();
if (st.phase === "initialized") await stepCreate();
for (let round = 0; round < 3 && st.phase !== "reclaimed"; round++) {
  if (st.phase === "created" || (st.phase === "settled" && !(await isFired()))) await stepMove();
  if (st.phase === "moved") await stepSettle();
  if (st.phase === "settled" && (await isFired())) {
    log("Reckless was fired at the settle");
    await stepPark();
  }
  if (st.phase === "parked") await stepReclaim();
}
if (st.vault) await collectEvents();
log(`done: phase ${st.phase}, fired ${st.vault ? await isFired() : "n/a"}; lc ${lc(st.vault ?? "")}`);
