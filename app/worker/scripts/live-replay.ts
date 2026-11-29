/**
 * Live replay: drives the Unichain Sepolia pool with real mainnet ETH/USDC (Uniswap v3 0.05%) swap flow, scaled to the
 * pool's depth, in real time, from a throwaway wallet. See research/live-replay.md.
 *
 *   npx tsx scripts/live-replay.ts plan   --start 1794394800 --hours 3
 *   npx tsx scripts/live-replay.ts run    --start 1794394800 --hours 3
 *   npx tsx scripts/live-replay.ts report --from-block <n>      (Settled events of the three live vaults)
 *
 * Key: read from KEY_FILE (default ~/.config/hurdle/uitest.key). Never printed. Does not use src/ of the repo root or app/web.
 */
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homedir } from "node:os";
import { createPublicClient, createWalletClient, http, keccak256, concat, pad, toHex, formatEther, type Abi, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { getSqrtPriceAtTick } from "../src/tickmath.js";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "..", "..", "..");
const shared = join(repo, "app", "shared"); // not app/worker/shared, which can be a stale build copy
const dep = JSON.parse(readFileSync(join(shared, "deployment-1301.json"), "utf8"));
const abi = (n: string) => JSON.parse(readFileSync(join(shared, "abi", `${n}.json`), "utf8")) as Abi;
const vaultAbi = abi("HurdleVault"), hookAbi = abi("HurdleHook"), erc20Abi = abi("MockERC20"), swapAbi = abi("PoolSwapTest");

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const mode = process.argv[2] ?? "plan";
const CSV = arg("csv", join(repo, "data", "weeks", "2026-11-07.csv"))!;
const START = Number(arg("start", "1794394800"));
const HOURS = Number(arg("hours", "3"));
const GUARD = Number(arg("guard", "35")); // max |spot - TWAP10| in ticks the replay lets itself create (hook limit: 50)
const SPEED = Number(arg("speed", "1")); // 1 = real time
const LOG = arg("log", join(repo, "research", "live-replay-swaps.jsonl"))!;
const KEY_FILE = process.env.KEY_FILE ?? join(homedir(), ".config", "hurdle", "uitest.key");

const client = createPublicClient({ transport: http(dep.rpc, { retryCount: 3, retryDelay: 800 }) });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ts = () => new Date().toISOString().slice(11, 19);

// ---- pool reads
const word = (a: string) => pad(a as Hex, { size: 32 });
const int = (n: number) => pad(toHex(BigInt.asUintN(256, BigInt(n))), { size: 32 });
const poolId = keccak256(concat([word(dep.currency0), word(dep.currency1), int(dep.fee), int(dep.tickSpacing), word(dep.hook)]));
const slotBase = BigInt(keccak256(concat([poolId, pad(toHex(6n), { size: 32 })])));
const extsload = (slot: bigint) =>
  client.readContract({ address: dep.poolManager, abi: [{ type: "function", name: "extsload", inputs: [{ type: "bytes32" }], outputs: [{ type: "bytes32" }], stateMutability: "view" }], functionName: "extsload", args: [pad(toHex(slot), { size: 32 })] });
async function slot0() {
  const v = BigInt(await extsload(slotBase));
  let tick = Number((v >> 160n) & 0xffffffn); if (tick >= 0x800000) tick -= 0x1000000;
  return { sqrtPriceX96: v & ((1n << 160n) - 1n), tick };
}
const poolLiquidity = async () => BigInt(await extsload(slotBase + 3n)) & ((1n << 128n) - 1n);
const twap = (secs: number) => client.readContract({ address: dep.hook, abi: hookAbi, functionName: "consult", args: [poolId, secs] }).then(Number);

// ---- data: mainnet token0 = USDC, token1 = WETH. amount > 0 means that token went INTO the v3 pool.
interface Row { ts: number; usdcIn: bigint; wethIn: bigint; liq: bigint; tick: number }
function load(): Row[] {
  const lines = readFileSync(CSV, "utf8").trim().split("\n").slice(1);
  const lo = START, hi = START + HOURS * 3600;
  const out: Row[] = [];
  for (const l of lines) {
    const c = l.split(",");
    const t = Number(c[1]);
    if (t < lo || t >= hi) continue;
    const a0 = BigInt(c[3]), a1 = BigInt(c[4]);
    out.push({ ts: t, usdcIn: a0 > 0n ? a0 : 0n, wethIn: a1 > 0n ? a1 : 0n, liq: BigInt(c[6]), tick: Number(c[7]) });
  }
  return out;
}
const median = (xs: bigint[]) => [...xs].sort((a, b) => (a < b ? -1 : 1))[Math.floor(xs.length / 2)];

/** Scale = live in-range pool liquidity / median mainnet in-range liquidity of the window: price impact per swap then matches mainnet's. Decimals agree (USDC 6 / WETH 18 both sides), so raw units scale directly. */
const scaled = (x: bigint, num: bigint, den: bigint) => (x * num) / den;

async function run(rows: Row[], dry: boolean) {
  const Lpool = await poolLiquidity();
  const Lmain = median(rows.map((r) => r.liq));
  const sumUsdc = rows.reduce((s, r) => s + r.usdcIn, 0n), sumWeth = rows.reduce((s, r) => s + r.wethIn, 0n);
  console.log(`swaps ${rows.length} over ${HOURS}h from ${START}; pool L ${Lpool}, mainnet median L ${Lmain}, scale ${(Number(Lpool) / Number(Lmain)).toFixed(5)}`);
  console.log(`mainnet gross in: ${Number(sumUsdc) / 1e6} USDC, ${Number(sumWeth) / 1e18} WETH; scaled: ${(Number(scaled(sumUsdc, Lpool, Lmain)) / 1e6).toFixed(0)} mUSDC, ${(Number(scaled(sumWeth, Lpool, Lmain)) / 1e18).toFixed(2)} mWETH`);
  if (dry) return;

  let pk = readFileSync(KEY_FILE, "utf8").trim(); if (!pk.startsWith("0x")) pk = "0x" + pk;
  const account = privateKeyToAccount(pk as Hex);
  const wallet = createWalletClient({ account, transport: http(dep.rpc, { retryCount: 3, retryDelay: 800 }) });
  console.log(`wallet ${account.address}, ETH ${formatEther(await client.getBalance({ address: account.address }))}`);

  const write = async (req: object) => {
    const hash = await wallet.writeContract({ ...req, chain: undefined } as never);
    const rc = await client.waitForTransactionReceipt({ hash, timeout: 90_000 });
    return { hash, rc };
  };
  // mocks: mint (public faucet) when short of the worst case, approve the router once
  for (const [tok, need] of [[dep.mUSDC, scaled(sumUsdc, Lpool, Lmain)], [dep.mWETH, scaled(sumWeth, Lpool, Lmain)]] as const) {
    const bal = (await client.readContract({ address: tok, abi: erc20Abi, functionName: "balanceOf", args: [account.address] })) as bigint;
    if (bal < (need * 12n) / 10n) { const r = await write({ address: tok, abi: erc20Abi, functionName: "mint", args: [account.address, (need * 15n) / 10n] }); console.log(`minted ${tok} ${r.hash}`); }
    const al = (await client.readContract({ address: tok, abi: erc20Abi, functionName: "allowance", args: [account.address, dep.swapRouter] })) as bigint;
    if (al < (1n << 200n)) await write({ address: tok, abi: erc20Abi, functionName: "approve", args: [dep.swapRouter, (1n << 256n) - 1n] });
  }

  const key = { currency0: dep.currency0, currency1: dep.currency1, fee: dep.fee, tickSpacing: dep.tickSpacing, hooks: dep.hook };
  const t0 = Date.now(), base = rows[0].ts;
  let sent = 0, skipped = 0;
  for (const r of rows) {
    const due = t0 + ((r.ts - base) * 1000) / SPEED;
    if (due > Date.now()) await sleep(due - Date.now());
    // mainnet USDC in = user buys WETH: pool price (mUSDC per mWETH, token1/token0) goes up => zeroForOne = false
    const zeroForOne = r.usdcIn === 0n;
    const amtIn = scaled(zeroForOne ? r.wethIn : r.usdcIn, Lpool, Lmain);
    if (amtIn === 0n) { skipped++; continue; }
    let s0, tw;
    try { s0 = await slot0(); tw = await twap(600); } catch (e) { console.log(`${ts()} read failed, skip: ${String(e).slice(0, 80)}`); skipped++; continue; }
    // TWAP guard: never push spot more than GUARD ticks from the 10-min TWAP (hook limit 50); partial-fill at the bound
    const bound = zeroForOne ? tw - GUARD : tw + GUARD;
    if (zeroForOne ? s0.tick <= bound : s0.tick >= bound) { skipped++; appendFileSync(LOG, JSON.stringify({ t: ts(), skip: "guard", tick: s0.tick, twap: tw, mainnetTs: r.ts }) + "\n"); continue; }
    const limit = getSqrtPriceAtTick(bound);
    try {
      const { hash, rc } = await write({
        address: dep.swapRouter, abi: swapAbi, functionName: "swap",
        args: [key, { zeroForOne, amountSpecified: -amtIn, sqrtPriceLimitX96: limit }, { takeClaims: false, settleUsingBurn: false }, "0x"],
      });
      sent++;
      appendFileSync(LOG, JSON.stringify({ t: ts(), mainnetTs: r.ts, dir: zeroForOne ? "mWETH->mUSDC" : "mUSDC->mWETH", amtIn: amtIn.toString(), tickBefore: s0.tick, twap10: tw, block: Number(rc.blockNumber), ok: rc.status === "success", tx: hash }) + "\n");
      if (sent % 10 === 0) console.log(`${ts()} sent ${sent}/${rows.length} skipped ${skipped} tick ${s0.tick} twap ${tw} tx ${hash}`);
    } catch (e) {
      skipped++;
      appendFileSync(LOG, JSON.stringify({ t: ts(), mainnetTs: r.ts, err: String(e).slice(0, 160) }) + "\n");
      console.log(`${ts()} swap failed: ${String(e).slice(0, 100)}`);
    }
  }
  console.log(`done: sent ${sent}, skipped ${skipped}`);
}

async function report() {
  const from = BigInt(arg("from-block", "0")!);
  for (const [name, v] of [["Patient", dep.patientVault], ["Chaser", dep.chaserVault], ["Reckless", dep.recklessVault]]) {
    const head = await client.getBlockNumber();
    const logs: any[] = [];
    for (let a = from; a <= head; a += 1000n) // the RPC caps eth_getLogs at 1000 blocks
      logs.push(...(await client.getContractEvents({ address: v, abi: vaultAbi, eventName: "Settled", fromBlock: a, toBlock: a + 999n < head ? a + 999n : head })));
    for (const l of logs as any[]) {
      const { nav, bench, take, shortfallPaid, bond } = l.args;
      const blk = await client.getBlock({ blockNumber: l.blockNumber });
      console.log(`${name} ${new Date(Number(blk.timestamp) * 1000).toISOString()} block ${l.blockNumber} nav ${Number(nav) / 1e6} par ${Number(bench) / 1e6} ${nav >= bench ? "BEAT" : "MISS"} take ${Number(take) / 1e6} shortfall ${Number(shortfallPaid) / 1e6} bond ${Number(bond) / 1e6} tx ${l.transactionHash}`);
    }
  }
}

if (mode === "report") await report();
else await run(load(), mode === "plan");
