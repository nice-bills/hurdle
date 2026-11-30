import { BaseError, ContractFunctionRevertedError, createWalletClient, decodeAbiParameters, decodeErrorResult, http, formatEther, type Abi, type Hex } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { chain, lc, readSlot0, computePoolId, type Client } from "./chain.js";
import { deployment, v7Vaults, env, erc20Abi, hookAbi, parHistoryAbi, swapTestAbi, vaultAbi } from "./config.js";
import type { Db } from "./db.js";
import { bus } from "./bus.js";
import { state } from "./state.js";
import { getSqrtPriceAtTick, maxUsableTick, minUsableTick } from "./tickmath.js";
import { errMsg, log, sleep, withRetry } from "./util.js";

const MIN_ETH = BigInt(process.env.KEEPER_MIN_ETH_WEI ?? "300000000000000"); // default 0.0003 ETH: below this the keeper skips transactions
const USDC = 10n ** 6n;
const WETH = 10n ** 18n;
// Sized for the arbitrage leg (up to ARB_MAX_TICKS on a ~1e17-liquidity pool is ~15 mWETH) plus the round trip.
const MIN_USDC = 100_000n * USDC;
const MINT_USDC = 5_000_000n * USDC;
const MIN_WETH = 40n * WETH;
const MINT_WETH = 400n * WETH;
const MAX_UINT = (1n << 256n) - 1n;

/** Reverts the keeper expects in normal operation: a simulation failing with one of these is skipped, not a failure. */
export const EXPECTED_REVERTS = new Set(["AlreadyParked", "EpochNotOver", "PriceDeviation", "PriceLimitAlreadyExceeded"]);
const SETTLE_CHECK_MS = 60_000;
const SKIP_EVERY_MS = 60 * 60 * 1000; // record one skipped row per vault/action per hour
const PRICE_LIMIT_ALREADY_EXCEEDED = "0x7c9c6e8f"; // PoolManager/Pool error: the swap's price limit is already on the wrong side of spot
const WRAPPED_ERROR = "0x90bfb865"; // PoolManager WrappedError(address target, bytes4 selector, bytes reason, bytes details)

/** Custom-error name from raw revert data; unwraps PoolManager WrappedError (hook reverts surface that way). */
export function revertNameFromRaw(raw: unknown, depth = 0): string | undefined {
  if (typeof raw !== "string" || raw.length < 10 || depth > 2) return undefined;
  if (raw.slice(0, 10).toLowerCase() === PRICE_LIMIT_ALREADY_EXCEEDED) return "PriceLimitAlreadyExceeded";
  if (raw.slice(0, 10).toLowerCase() === WRAPPED_ERROR) {
    try {
      const [, , reason] = decodeAbiParameters([{ type: "address" }, { type: "bytes4" }, { type: "bytes" }, { type: "bytes" }], ("0x" + raw.slice(10)) as Hex);
      return revertNameFromRaw(reason, depth + 1);
    } catch {
      return undefined;
    }
  }
  for (const abi of [vaultAbi, hookAbi]) {
    try {
      return decodeErrorResult({ abi, data: raw as Hex }).errorName;
    } catch {
      /* try next ABI */
    }
  }
  return undefined;
}

/** Decoded custom-error name of a simulation/call revert, or undefined when it is not a decodable revert. */
export function revertName(e: unknown): string | undefined {
  if (!(e instanceof BaseError)) return undefined;
  const rev = e.walk((x) => x instanceof ContractFunctionRevertedError);
  if (!(rev instanceof ContractFunctionRevertedError)) return undefined;
  return rev.data?.errorName ?? revertNameFromRaw((rev as unknown as { raw?: string }).raw);
}

/** " (Name)" or " (data 0x...)" for a contract revert, so a failed row says why (errMsg keeps only the first line, which cuts the signature). */
export function revertDetail(e: unknown): string {
  const name = revertName(e);
  if (name) return ` (${name})`;
  if (e instanceof BaseError) {
    const rev = e.walk((x) => x instanceof ContractFunctionRevertedError);
    const raw = (rev as unknown as { raw?: string } | null)?.raw;
    if (typeof raw === "string" && raw.length > 2) return ` (data ${raw.slice(0, 74)})`;
  }
  return "";
}

export interface TxReq {
  address: Hex;
  abi: Abi;
  functionName: string;
  args?: readonly unknown[];
  value?: bigint;
}

export type SendWallet = { writeContract: (req: never) => Promise<Hex> };

/** simulate/send/record helpers shared by the keeper and the curator bot (rows go to keeper_runs). */
export function makeSender(
  db: Db,
  client: Client,
  account: PrivateKeyAccount,
  wallet: SendWallet,
  expected: Set<string>,
  onRecord?: (action: string, vault: string | null, tx: string | null, ok: boolean, note: string | null) => void,
  onSkip?: (action: string, vault: string | null, reason: string) => void,
) {
  async function record(action: string, vault: string | null, tx: string | null, ok: boolean, note: string | null) {
    onRecord?.(action, vault, tx, ok, note);
    log("keeper", `${action}${vault ? " " + vault : ""} ${ok ? "ok" : "FAILED"}${tx ? " " + tx : ""}${note ? " :: " + note : ""}`);
    await insertRun(action, vault, tx, ok, false, note);
  }

  async function insertRun(action: string, vault: string | null, tx: string | null, ok: boolean, skipped: boolean, note: string | null) {
    try {
      await db.query("INSERT INTO keeper_runs (action,vault,tx,ok,skipped,note) VALUES ($1,$2,$3,$4,$5,$6)", [action, vault ? lc(vault) : null, tx, ok, skipped, note]);
    } catch (e) {
      log("keeper", `could not record run: ${errMsg(e)}`);
    }
  }

  /** The call would revert for an expected reason: nothing to do. Logged always, stored at most once per hour per vault/action. */
  async function recordSkipped(action: string, vault: string | null, reason: string) {
    log("keeper", `${action}${vault ? " " + vault : ""} skipped (${reason})`);
    onSkip?.(action, vault, reason);
    try {
      // Throttle only an identical repeat: a changed reason is stored at once (so a new failure is never hidden by an older skip row).
      const recent = await db.query(
        "SELECT 1 FROM keeper_runs WHERE skipped AND action=$1 AND vault IS NOT DISTINCT FROM $2 AND note=$4 AND ts > now() - ($3 * interval '1 millisecond') LIMIT 1",
        [action, vault ? lc(vault) : null, SKIP_EVERY_MS, reason],
      );
      if (recent.rows.length) return;
    } catch (e) {
      log("keeper", `skip throttle lookup failed: ${errMsg(e)}`);
      return;
    }
    await insertRun(action, vault, null, false, true, reason);
  }

  /** simulate -> send -> wait. Never throws; returns whether it succeeded on chain.
   *  A simulation that reverts with an expected reason (EXPECTED_REVERTS) is recorded as skipped, not failed. */
  async function send(action: string, vault: string | null, req: TxReq, note?: string): Promise<boolean> {
    let hash: Hex | undefined;
    try {
      let request: unknown;
      try {
        ({ request } = await withRetry(() => client.simulateContract({ account, ...req } as never), `simulate ${action}`, 4));
      } catch (e) {
        const name = revertName(e);
        if (name && expected.has(name)) {
          await recordSkipped(action, vault, name);
          return false;
        }
        throw e;
      }
      // Gas buffer: the simulation's estimate can be a hair short when state moves between simulate and mine
      // (an OutOfGas on a re-centre cost a vault hours out of range). 1.3x on every send.
      let gas: bigint | undefined;
      try {
        gas = ((await client.estimateContractGas({ account, ...req } as never)) * 13n) / 10n;
      } catch {
        gas = undefined; // fall back to the wallet's own estimate
      }
      hash = await wallet.writeContract((gas ? { ...(request as object), gas } : request) as never);
      const rc = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
      const ok = rc.status === "success";
      await record(action, vault, hash, ok, ok ? (note ?? null) : "transaction reverted on chain");
      return ok;
    } catch (e) {
      await record(action, vault, hash ?? null, false, `${errMsg(e)}${revertDetail(e)}`);
      return false;
    }
  }
  return { record, recordSkipped, send };
}

/** Current (v5) vaults: the deployment's three plus any the indexer found from the factory start block. */
export async function listVaults(db: Db): Promise<string[]> {
  const set = new Set<string>([lc(deployment.patientVault), lc(deployment.chaserVault), lc(deployment.recklessVault), ...v7Vaults(), ...(deployment.v7?.recklessVault ? [lc(deployment.v7.recklessVault)] : [])]);
  try {
    for (const r of (await db.query("SELECT address FROM vaults WHERE created_block >= $1", [deployment.factoryStartBlock])).rows) set.add(r.address as string);
  } catch (e) {
    log("keeper", `vault list from DB failed, using deployment vaults only: ${errMsg(e)}`);
  }
  return [...set];
}

export function makeKeeper(db: Db, client: Client) {
  if (!env.keeperKey) return null;
  const account = privateKeyToAccount(env.keeperKey);
  const wallet = createWalletClient({ account, chain, transport: http(env.rpcUrl, { retryCount: 2, retryDelay: 800, timeout: 30_000 }) });
  state.keeperAddress = account.address;

  const key = {
    currency0: deployment.currency0,
    currency1: deployment.currency1,
    fee: deployment.fee,
    tickSpacing: deployment.tickSpacing,
    hooks: deployment.hook,
  };
  const poolId = computePoolId();

  const { record, recordSkipped, send } = makeSender(db, client, account, wallet, EXPECTED_REVERTS, (action, vault, tx, ok, note) => {
    state.lastKeeperAction = { ts: new Date().toISOString(), action, vault, tx, ok, note };
  });

  async function refreshBalance() {
    try {
      state.keeperBalanceWei = await withRetry(() => client.getBalance({ address: account.address }), "balance", 4);
    } catch (e) {
      log("keeper", `balance read failed: ${errMsg(e)}`);
    }
    return state.keeperBalanceWei;
  }

  const bal = (token: Hex) =>
    withRetry(() => client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }) as Promise<bigint>, "erc20 balance", 4);

  async function ensureMocks(): Promise<boolean> {
    let ok = true;
    const router = deployment.swapRouter;
    for (const [token, min, mint, label] of [
      [deployment.mUSDC, MIN_USDC, MINT_USDC, "mUSDC"], // by token identity, not pool order (v5: currency0 = mWETH)
      [deployment.mWETH, MIN_WETH, MINT_WETH, "mWETH"],
    ] as const) {
      if ((await bal(token)) < min) {
        ok = (await send(`mint_${label}`, null, { address: token, abi: erc20Abi, functionName: "mint", args: [account.address, mint] })) && ok;
      }
      const allowance = (await withRetry(
        () => client.readContract({ address: token, abi: erc20Abi, functionName: "allowance", args: [account.address, router] }),
        "allowance",
        4,
      )) as bigint;
      if (allowance < MAX_UINT / 2n) {
        ok = (await send(`approve_${label}`, null, { address: token, abi: erc20Abi, functionName: "approve", args: [router, MAX_UINT] })) && ok;
      }
    }
    return ok;
  }

  /**
   * Reference tick the arbitrage leg holds spot to: TARGET_TICK, else deployment.keeperTargetTick, else the value stored by an earlier run (so a
   * restart does not re-anchor to a price the park swaps already moved), else the 1 h TWAP at startup.
   * To script a market move on purpose, set TARGET_TICK (or UPDATE cursor SET block=<tick> WHERE name='target_tick:<hook address lowercase>').
   */
  let target: number | null = null;
  const TARGET_KEY = `target_tick:${lc(deployment.hook)}`; // per pool: a stored v5 target never applies to v6
  async function loadTarget() {
    if (env.targetTick !== null) target = env.targetTick;
    else if (typeof deployment.keeperTargetTick === "number") {
      target = deployment.keeperTargetTick;
      log("keeper", `target tick ${target} from deployment keeperTargetTick`);
    } else {
      try {
        const r = await db.query("SELECT block FROM cursor WHERE name=$1", [TARGET_KEY]);
        if (r.rows.length) target = Number(r.rows[0].block);
      } catch (e) {
        log("keeper", `target tick lookup failed: ${errMsg(e)}`);
      }
    }
    if (target === null) {
      try {
        target = Number(await withRetry(() => client.readContract({ address: deployment.hook, abi: hookAbi, functionName: "consult", args: [poolId, 3600] }), "1h twap", 3));
      } catch {
        target = (await withRetry(() => readSlot0(client, poolId), "slot0", 4)).tick; // not enough history yet: current spot
      }
      log("keeper", `target tick initialised to ${target} (1 h TWAP at startup)`);
    }
    state.targetTick = target;
    try {
      await db.query("INSERT INTO cursor (name, block) VALUES ($2, $1) ON CONFLICT (name) DO UPDATE SET block = EXCLUDED.block", [target, TARGET_KEY]);
    } catch (e) {
      log("keeper", `target tick not persisted: ${errMsg(e)}`);
    }
  }

  const swapReqFor = (k: typeof key, zeroForOne: boolean, amount: bigint, limit: bigint, value?: bigint) =>
    ({
      address: deployment.swapRouter,
      abi: swapTestAbi,
      functionName: "swap",
      args: [k, { zeroForOne, amountSpecified: amount, sqrtPriceLimitX96: limit }, { takeClaims: false, settleUsingBurn: false }, "0x"],
      ...(value !== undefined ? { value } : {}),
    }) as TxReq;
  const swapReq = (zeroForOne: boolean, amount: bigint, limit: bigint) => swapReqFor(key, zeroForOne, amount, limit);

  /**
   * Keeper as arbitrageur: park steps and re-centres swap against the pool and leave spot off the market, which
   * the vaults then book as a "market move". Each run, if |spot - target| > ARB_THRESHOLD_TICKS, swap back toward
   * the target by at most ARB_MAX_TICKS (a larger gap closes over several runs).
   */
  async function arbitrage() {
    if (target === null) await loadTarget();
    if (target === null) return;
    const s0 = await stableSlot0(poolId, "slot0");
    const gap = s0.tick - target;
    if (Math.abs(gap) <= env.arbThresholdTicks) return;
    const step = Math.min(Math.abs(gap), env.arbMaxTicks);
    const toTick = s0.tick + (gap > 0 ? -step : step);
    // spot above target (higher tick): sell token0 (zeroForOne) to push it down; below: buy token0 to lift it
    const ok = await send("arb_to_target", null, swapReq(gap > 0, -(10n ** 30n), getSqrtPriceAtTick(toTick)), `spot ${s0.tick} -> ${toTick} (target ${target})`);
    if (ok) state.lastArbAt = Date.now();
  }

  /** Round trip: roundTripTicks down (capped by ROUNDTRIP_WETH of input) then back to the starting price. Synthetic volume, fees and fresh TWAP observations. */
  async function roundTrip() {
    const s0 = await withRetry(() => readSlot0(client, poolId), "slot0", 4);
    const swap = swapReq;
    const size = BigInt(Math.round(env.roundTripWeth * 1e6)) * 10n ** 12n; // whole mWETH, 6 decimals of precision
    const down = await send(
      "swap_down",
      null,
      swap(true, -size, getSqrtPriceAtTick(s0.tick - env.roundTripTicks)),
      `from tick ${s0.tick}`,
    );
    // Return leg even if the first failed after landing? Only when it succeeded, otherwise price is unchanged.
    if (!down) return;
    // The public RPC is load-balanced and can answer from a block before the down leg; simulating the
    // return leg there reverts PriceLimitAlreadyExceeded (spot == limit). Wait until spot is visibly below s0.
    for (let i = 0; i < 15; i++) {
      const s1 = await withRetry(() => readSlot0(client, poolId), "slot0", 4);
      if (s1.sqrtPriceX96 < s0.sqrtPriceX96) {
        await sendReturnLeg("swap_up", swap(false, -(10n ** 30n), s0.sqrtPriceX96) as TxReq, `back to sqrtPrice ${s0.sqrtPriceX96}`);
        return;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    log("keeper", "swap_up skipped: RPC never showed the down leg");
  }


  /**
   * v7 native ETH / mUSDC pool (currency0 = ETH): the same synthetic flow and arbitrage as the v6 pool, sized to its depth
   * (about 0.02 ETH full range plus the vaults' own liquidity). Selling ETH sends msg.value; PoolSwapTest refunds what it does not use.
   * Own target tick (stored per pool), own action names (`*_native`), and never throws: a native failure must not stop the v6 flow or settling.
   */
  const nativeKey = deployment.v7
    ? ({ currency0: "0x0000000000000000000000000000000000000000", currency1: deployment.mUSDC, fee: deployment.fee, tickSpacing: deployment.tickSpacing, hooks: deployment.hook } as typeof key)
    : null;
  const nativePoolId = deployment.v7 ? (deployment.v7.nativePoolId as Hex) : null;
  const NATIVE_TARGET_KEY = `target_tick:${lc(deployment.hook)}:native`;
  let nativeTarget: number | null = null;
  const nativeSize = () => BigInt(Math.round(env.nativeRoundTripEth * 1e6)) * 10n ** 12n; // whole ETH, 6 decimals of precision
  const nativeArbCap = () => BigInt(Math.round(env.nativeArbMaxEth * 1e6)) * 10n ** 12n;

  async function loadNativeTarget() {
    if (!nativePoolId) return;
    if (typeof deployment.keeperTargetTick === "number") nativeTarget = deployment.keeperTargetTick; // the native pool opened at the v6 price
    else {
      try {
        const r = await db.query("SELECT block FROM cursor WHERE name=$1", [NATIVE_TARGET_KEY]);
        if (r.rows.length) nativeTarget = Number(r.rows[0].block);
      } catch (e) {
        log("keeper", `native target tick lookup failed: ${errMsg(e)}`);
      }
    }
    if (nativeTarget === null) {
      try {
        nativeTarget = Number(await withRetry(() => client.readContract({ address: deployment.hook, abi: hookAbi, functionName: "consult", args: [nativePoolId, 3600] }), "1h twap native", 3));
      } catch {
        nativeTarget = (await withRetry(() => readSlot0(client, nativePoolId), "slot0 native", 4)).tick;
      }
    }
    log("keeper", `native pool target tick ${nativeTarget}`);
    try {
      await db.query("INSERT INTO cursor (name, block) VALUES ($2, $1) ON CONFLICT (name) DO UPDATE SET block = EXCLUDED.block", [nativeTarget, NATIVE_TARGET_KEY]);
    } catch (e) {
      log("keeper", `native target tick not persisted: ${errMsg(e)}`);
    }
  }

  /** ETH the native flow may put into a swap right now: what is above twice the gas floor, never more than `cap`. 0 = skip. */
  function nativeSpendable(cap: bigint): bigint {
    const eth = state.keeperBalanceWei;
    if (eth === null || eth <= MIN_ETH * 2n) return 0n;
    const room = eth - MIN_ETH * 2n;
    return room < cap ? room : cap;
  }

  /**
   * Return leg of a round trip. The node that simulates it can lag the node that showed the down leg (PriceLimitAlreadyExceeded,
   * now a skip); leaving spot displaced until the next arbitrage is worse than a short retry, so try up to 3 times, 2 s apart.
   */
  async function sendReturnLeg(action: string, req: TxReq, note: string) {
    for (let i = 0; i < 3; i++) {
      if (await send(action, null, req, note)) return true;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return false;
  }

  /**
   * Spot read that survives the load-balanced public RPC: right after our own swap a lagging node can still answer with the
   * state before it (the round trip's down leg). The arbitrage then aims at a price spot has already reached and the simulation,
   * served by a fresher node, reverts PriceLimitAlreadyExceeded. Read until two reads 1.5 s apart agree (max 5 reads).
   */
  async function stableSlot0(id: Hex, label: string) {
    let prev = await withRetry(() => readSlot0(client, id), label, 4);
    for (let i = 0; i < 4; i++) {
      await new Promise((r) => setTimeout(r, 1500));
      const cur = await withRetry(() => readSlot0(client, id), label, 4);
      if (cur.sqrtPriceX96 === prev.sqrtPriceX96) return cur;
      prev = cur;
    }
    return prev;
  }

  async function nativeArbitrage() {
    if (!nativeKey || !nativePoolId) return;
    if (nativeTarget === null) await loadNativeTarget();
    if (nativeTarget === null) return;
    const s0 = await stableSlot0(nativePoolId, "slot0 native");
    const gap = s0.tick - nativeTarget;
    if (Math.abs(gap) <= env.arbThresholdTicks) return;
    const step = Math.min(Math.abs(gap), env.arbMaxTicks);
    const toTick = s0.tick + (gap > 0 ? -step : step);
    const note = `native spot ${s0.tick} -> ${toTick} (target ${nativeTarget})`;
    if (gap > 0) {
      // spot above target: sell ETH (needs msg.value); exact input = the spendable cap, the price limit usually stops it first
      const value = nativeSpendable(nativeArbCap());
      if (value === 0n) return;
      await send("arb_to_target_native", null, swapReqFor(nativeKey, true, -value, getSqrtPriceAtTick(toTick), value), note);
    } else {
      await send("arb_to_target_native", null, swapReqFor(nativeKey, false, -(10n ** 30n), getSqrtPriceAtTick(toTick)), note);
    }
  }

  async function nativeRoundTrip() {
    if (!nativeKey || !nativePoolId) return;
    const size = nativeSpendable(nativeSize());
    if (size < nativeSize() / 4n) return; // not enough ETH above the gas floor for a meaningful leg
    const s0 = await withRetry(() => readSlot0(client, nativePoolId), "slot0 native", 4);
    const down = await send("swap_down_native", null, swapReqFor(nativeKey, true, -size, getSqrtPriceAtTick(s0.tick - env.roundTripTicks), size), `native from tick ${s0.tick}`);
    if (!down) return;
    for (let i = 0; i < 15; i++) {
      const s1 = await withRetry(() => readSlot0(client, nativePoolId), "slot0 native", 4);
      if (s1.sqrtPriceX96 < s0.sqrtPriceX96) {
        await sendReturnLeg("swap_up_native", swapReqFor(nativeKey, false, -(10n ** 30n), s0.sqrtPriceX96), `native back to sqrtPrice ${s0.sqrtPriceX96}`);
        return;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }
    log("keeper", "swap_up_native skipped: RPC never showed the down leg");
  }

  /** Native flow, isolated: any error is logged and swallowed. */
  async function nativeFlow(roundTrip: boolean) {
    if (!nativeKey) return;
    try {
      await nativeArbitrage();
      if (roundTrip) await nativeRoundTrip();
    } catch (e) {
      log("keeper", `native flow error (continuing): ${errMsg(e)}`);
    }
  }

  const vaultList = () => listVaults(db);

  async function maintainVaults() {
    const block = await withRetry(() => client.getBlock(), "latest block", 4);
    const now = block.timestamp;
    const full = { lo: minUsableTick(deployment.tickSpacing), hi: maxUsableTick(deployment.tickSpacing) };
    for (const addr of await vaultList()) {
      const v = addr as Hex;
      try {
        const r = await withRetry(
          () =>
            client.multicall({
              contracts: ["epochStart", "epochSeconds", "fired", "position", "totalSupply"].map((functionName) => ({ address: v, abi: vaultAbi as Abi, functionName })),
              allowFailure: false,
            }),
          `vault state ${addr}`,
          4,
        );
        const [epochStart, epochSeconds, fired, pos] = r as [bigint, number, boolean, readonly [number, number, bigint]];
        const due = now >= epochStart + BigInt(epochSeconds);
        log("keeper", `vault ${addr}: ${due ? "epoch over, settling" : `epoch ends in ${Number(epochStart) + Number(epochSeconds) - Number(now)}s`}${fired ? ", FIRED" : ""}`);
        if (due) {
          // Tell the curator loop right away: a shortfall must be repaid inside the 300 s deposit window.
          if (await send("settle", addr, { address: v, abi: vaultAbi, functionName: "settle" })) bus.emit("settled", addr);
        }
        if (fired) {
          // Full-range ticks are not enough: the contract counts a vault parked only once <= 2% of NAV is idle,
          // and each park step swaps within a price band, so keep stepping until it reverts AlreadyParked
          // (an expected revert, skipped in simulation).
          await send("rebalance_park", addr, { address: v, abi: vaultAbi, functionName: "rebalance", args: [0, 0] });
        }
      } catch (e) {
        await record("vault_check", addr, null, false, errMsg(e));
      }
    }
  }

  /**
   * ParHistory: one pokeMany transaction checkpoints every pool that is due (the v6 pool and the native pool).
   * Skipped when nothing is due (the contract rate-limits per pool, so a settle right after a poke costs no gas).
   * Never throws: a failed checkpoint must not stop settling.
   */
  async function pokeHistory() {
    const ph = deployment.parHistory;
    if (!ph) return;
    try {
      const keys = [key, ...(nativeKey ? [nativeKey] : [])];
      const dues = await Promise.all(
        keys.map((k) => withRetry(() => client.readContract({ address: ph, abi: parHistoryAbi, functionName: "due", args: [k] }) as Promise<boolean>, "par due", 3)),
      );
      const ready = keys.filter((_, i) => dues[i]);
      if (!ready.length) return;
      await send("poke_par_history", null, { address: ph, abi: parHistoryAbi, functionName: "pokeMany", args: [ready] }, `${ready.length} pool(s)`);
    } catch (e) {
      log("keeper", `par history poke error (continuing): ${errMsg(e)}`);
    }
  }

  async function tick() {
    const eth = await refreshBalance();
    if (eth !== null && eth < MIN_ETH) {
      await record("skip_low_gas", null, null, false, `keeper balance ${formatEther(eth)} ETH is below ${formatEther(MIN_ETH)}; fund ${account.address}`);
      return;
    }
    // Swaps need funded, approved mocks; settling/parking does not, so it runs regardless.
    if (await ensureMocks()) {
      await arbitrage();
      await roundTrip();
      await nativeFlow(true);
    }
    await maintainVaults();
    await pokeHistory();
    // park steps and settlements just moved spot: bring it back now, not ten minutes later
    if (await ensureMocks()) {
      await arbitrage();
      await nativeFlow(false);
    }
    await refreshBalance();
    state.lastKeeperRunAt = Date.now();
  }

  /** Cheap check between full ticks, so a finished epoch is settled within about a minute (no swaps, no mints). */
  async function settleOnly() {
    const eth = await refreshBalance();
    if (eth !== null && eth < MIN_ETH) return;
    await maintainVaults();
    await pokeHistory(); // a settle just landed: checkpoint par at the same time (rate-limited on chain)
    state.lastKeeperRunAt = Date.now();
  }

  let lastFull = 0;
  return {
    address: account.address,
    tick,
    async run(signal: { stopped: boolean }) {
      log("keeper", `starting; keeper ${account.address}, full tick every ${env.keeperMs / 1000}s, settle check every ${Math.min(env.keeperMs, SETTLE_CHECK_MS) / 1000}s`);
      await refreshBalance();
      try {
        await loadTarget();
      } catch (e) {
        log("keeper", `target tick init failed (will retry on first arbitrage): ${errMsg(e)}`);
      }
      await sleep(15_000);
      while (!signal.stopped) {
        try {
          if (Date.now() - lastFull >= env.keeperMs) {
            lastFull = Date.now();
            await tick();
          } else {
            await settleOnly();
          }
        } catch (e) {
          state.lastKeeperError = errMsg(e);
          log("keeper", `tick error (continuing): ${errMsg(e)}`);
        }
        await sleep(Math.min(env.keeperMs, SETTLE_CHECK_MS));
      }
    },
  };
}
