/**
 * v7 outsider run, unattended. Run: `cd app/worker && npx tsx scripts/v7-outsider.ts` (REHEARSE=1 against an anvil fork).
 *
 * Who: a fresh throwaway wallet (`outsider.key`) and a second fresh address (`outsider2.key`), both in ~/.config/hurdle/ (chmod 600, never
 * printed). The deployer is the curator and tops up the two native vaults.
 *
 * Per vault, inside the 300 s deposit window that follows each settle:
 *   - native vaults: the curator posts a little more bond and deposits ETH (size), then the outsider deposits ETH;
 *   - ERC20 vaults: the outsider mints mWETH/mUSDC from the faucet and deposits;
 *   - the outsider sends half its shares to the second address.
 * One epoch later (after the next settle) the outsider and the second address both withdraw. Leftover ETH goes back to the deployer.
 * State is kept in script/out/v7-outsider-state.json, so the script can be restarted at any point.
 */
import { formatEther, parseEther, type Address } from "viem";
import { DEPLOYER_FLOOR, chainTime, dep, deployerAddr, erc20Abi, lc, log, pub, read, saveState, loadState, send, sendEth, sleep, vaultAbi, wallet, waitUntil, ZERO } from "./v7-live-lib.js";

const STATE = "v7-outsider-state.json";
const WINDOW_OPEN_FOR = 270; // deposit() reverts after 300 s; leave room for block time
const KEEPER_GRACE = 75; // wait this long after an epoch end for the Render keeper, then settle() ourselves
const CURATOR_ETH = parseEther(process.env.CURATOR_ETH ?? "0.0026"); // per native vault
const OUTSIDER_ETH = parseEther(process.env.OUTSIDER_ETH ?? "0.0012"); // per native vault
const OUTSIDER_WETH = parseEther("0.05"); // ERC20 vaults: mWETH side of the outsider's deposit
const EXTRA_BOND = 1_000_000n; // 1 mUSDC more bond per native vault (capacity = bond / 2%)

type VState = {
  curatorBond?: boolean;
  curatorDeposited?: boolean;
  deposited?: boolean;
  attempts?: number;
  lastTriedEpoch?: number;
  epochAtDeposit?: number;
  shares?: string;
  transferred?: boolean;
  withdrawn?: boolean;
  withdrawn2?: boolean;
};
type State = { prepDone?: boolean; funded2?: boolean; swept?: boolean; vaults: Record<string, VState> };

const v7 = dep.v7;
const VAULTS: { name: string; addr: Address; native: boolean }[] = [
  { name: "native Patient", addr: v7.nativePatientVault, native: true },
  { name: "native Chaser", addr: v7.nativeChaserVault, native: true },
  { name: "ERC20 Patient", addr: v7.erc20PatientVault, native: false },
  { name: "ERC20 Chaser", addr: v7.erc20ChaserVault, native: false },
];

const out = wallet("outsider");
const out2 = wallet("outsider2");
const cur = wallet("deployer");
const st: State = loadState<State>(STATE, { vaults: {} });
const vs = (a: string) => (st.vaults[lc(a)] ??= {});
const save = () => saveState(STATE, st);

async function prep() {
  if (st.prepDone) return;
  log(`outsider ${out.acct.address}, second address ${out2.acct.address}`);
  // Outsider: faucet mocks and approvals (the mocks have a public mint: this is the faucet).
  const need = [
    { token: dep.mUSDC as Address, amount: 5_000n * 10n ** 6n },
    { token: dep.mWETH as Address, amount: 2n * 10n ** 18n },
  ];
  for (const { token, amount } of need) {
    const bal = await read<bigint>(token, erc20Abi, "balanceOf", [out.acct.address]);
    if (bal < amount) await send(out, `outsider faucet mint ${token === dep.mUSDC ? "mUSDC" : "mWETH"}`, { address: token, abi: erc20Abi, functionName: "mint", args: [out.acct.address, amount] });
  }
  for (const v of VAULTS) {
    for (const token of v.native ? [dep.mUSDC] : [dep.mUSDC, dep.mWETH]) {
      const a = await read<bigint>(token, erc20Abi, "allowance", [out.acct.address, v.addr]);
      if (a < 2n ** 200n) await send(out, `outsider approve ${v.name}`, { address: token, abi: erc20Abi, functionName: "approve", args: [v.addr, 2n ** 256n - 1n] }, v.addr);
    }
  }
  // Curator (deployer): mUSDC for the native deposits and bond, approvals, extra bond.
  const cBal = await read<bigint>(dep.mUSDC, erc20Abi, "balanceOf", [cur.acct.address]);
  if (cBal < 60_000_000n) await send(cur, "curator faucet mint mUSDC", { address: dep.mUSDC, abi: erc20Abi, functionName: "mint", args: [cur.acct.address, 200_000_000n] });
  for (const v of VAULTS.filter((x) => x.native)) {
    const a = await read<bigint>(dep.mUSDC, erc20Abi, "allowance", [cur.acct.address, v.addr]);
    if (a < 2n ** 200n) await send(cur, `curator approve ${v.name}`, { address: dep.mUSDC, abi: erc20Abi, functionName: "approve", args: [v.addr, 2n ** 256n - 1n] }, v.addr);
    if (!vs(v.addr).curatorBond) {
      await send(cur, `curator postBond ${v.name} (+1 mUSDC, raises capacity)`, { address: v.addr, abi: vaultAbi, functionName: "postBond", args: [EXTRA_BOND] }, v.addr);
      vs(v.addr).curatorBond = true;
      save();
    }
  }
  st.prepDone = true;
  save();
}

/** True when a deposit can go in right now. Settles the vault ourselves when the keeper is late. */
async function windowOpen(v: { name: string; addr: Address }): Promise<boolean> {
  const [start, secs] = await Promise.all([read<bigint>(v.addr, vaultAbi, "epochStart"), read<number>(v.addr, vaultAbi, "epochSeconds")]);
  const t = await chainTime();
  const s = Number(start);
  if (t <= s + WINDOW_OPEN_FOR) return true;
  const end = s + Number(secs);
  if (t >= end + KEEPER_GRACE) {
    log(`${v.name}: epoch over for ${t - end}s and not settled by the keeper; settling from the script`);
    try {
      await send(cur, `settle ${v.name} (script fallback)`, { address: v.addr, abi: vaultAbi, functionName: "settle" }, v.addr);
    } catch (e) {
      log(`${v.name}: settle failed: ${String(e).split("\n")[0].slice(0, 160)}`);
      return false;
    }
    return true;
  }
  return false;
}

/** Shares worth about `ethTarget` of token0 right now, and a slack-padded quote. */
async function quote(vault: Address, ethTarget: bigint) {
  const supply = await read<bigint>(vault, vaultAbi, "totalSupply");
  const [h0] = await read<[bigint, bigint]>(vault, vaultAbi, "previewWithdraw", [supply]);
  const shares = (supply * ethTarget) / h0;
  const [a0, a1] = await read<[bigint, bigint]>(vault, vaultAbi, "previewDeposit", [shares]);
  return { shares, max0: (a0 * 110n) / 100n + 10_000n, max1: (a1 * 110n) / 100n + 10_000n, a0, a1 };
}

async function doDeposits(v: (typeof VAULTS)[number]) {
  const s = vs(v.addr);
  const epoch = Number(await read<bigint>(v.addr, vaultAbi, "epochStart"));
  if (s.lastTriedEpoch === epoch) return; // one attempt per window
  // Curator top-up (native only)
  if (v.native && !s.curatorDeposited) {
    s.lastTriedEpoch = epoch;
    save();
    try {
      const q = await quote(v.addr, CURATOR_ETH);
      await send(cur, `curator deposit ${v.name} (~${formatEther(q.a0)} ETH + ${Number(q.a1) / 1e6} mUSDC)`, { address: v.addr, abi: vaultAbi, functionName: "deposit", args: [q.shares, q.max0, q.max1], value: q.max0 }, v.addr);
      s.curatorDeposited = true;
    } catch (e) {
      log(`${v.name}: curator deposit failed: ${String(e).split("\n")[0].slice(0, 200)}`);
    }
    save();
  }
  // Outsider deposit
  if (!s.deposited) {
    s.lastTriedEpoch = epoch;
    s.attempts = (s.attempts ?? 0) + 1;
    save();
    try {
      const q = await quote(v.addr, v.native ? OUTSIDER_ETH : OUTSIDER_WETH);
      const bal0 = await read<bigint>(v.addr, vaultAbi, "balanceOf", [out.acct.address]);
      await send(out, `outsider deposit ${v.name} (~${formatEther(q.a0)} ${v.native ? "ETH" : "mWETH"} + ${Number(q.a1) / 1e6} mUSDC)`, { address: v.addr, abi: vaultAbi, functionName: "deposit", args: [q.shares, q.max0, q.max1], value: v.native ? q.max0 : 0n }, v.addr);
      const bal1 = await read<bigint>(v.addr, vaultAbi, "balanceOf", [out.acct.address]);
      s.deposited = true;
      s.shares = String(bal1 - bal0);
      s.epochAtDeposit = Number(await read<bigint>(v.addr, vaultAbi, "epochStart"));
    } catch (e) {
      log(`${v.name}: outsider deposit failed (attempt ${s.attempts}): ${String(e).split("\n")[0].slice(0, 200)}`);
    }
    save();
  }
  if (s.deposited && !s.transferred) await doTransfer(v);
}

async function doTransfer(v: (typeof VAULTS)[number]) {
  const s = vs(v.addr);
  if (!st.funded2) {
    await sendEth(out, "outsider -> second address: gas money 0.0003 ETH", out2.acct.address, parseEther("0.0003"));
    st.funded2 = true;
    save();
  }
  const half = BigInt(s.shares!) / 2n;
  try {
    await send(out, `outsider transfers half its ${v.name} shares to the second address`, { address: v.addr, abi: vaultAbi, functionName: "transfer", args: [out2.acct.address, half] }, v.addr);
    s.transferred = true;
  } catch (e) {
    log(`${v.name}: transfer failed: ${String(e).split("\n")[0].slice(0, 200)}`);
  }
  save();
}

/** After the epoch rolled (a settle happened since the deposit): both holders withdraw everything. */
async function doWithdraw(v: (typeof VAULTS)[number]) {
  const s = vs(v.addr);
  if (!s.transferred || (s.withdrawn && s.withdrawn2)) return;
  let epoch = Number(await read<bigint>(v.addr, vaultAbi, "epochStart"));
  if (epoch <= (s.epochAtDeposit ?? 0)) {
    // the epoch is over and the keeper has not settled it: do it ourselves
    const secs = Number(await read<number>(v.addr, vaultAbi, "epochSeconds"));
    if ((await chainTime()) < epoch + secs + KEEPER_GRACE) return;
    await send(cur, `settle ${v.name} (script fallback)`, { address: v.addr, abi: vaultAbi, functionName: "settle" }, v.addr);
    epoch = Number(await read<bigint>(v.addr, vaultAbi, "epochStart"));
    if (epoch <= (s.epochAtDeposit ?? 0)) return;
  }
  for (const [who, flag, label] of [
    [out, "withdrawn", "outsider"],
    [out2, "withdrawn2", "second address"],
  ] as const) {
    if (s[flag]) continue;
    const bal = await read<bigint>(v.addr, vaultAbi, "balanceOf", [who.acct.address]);
    if (bal === 0n) {
      s[flag] = true;
      continue;
    }
    try {
      await send(who, `${label} withdraws all ${v.name} shares after the next settle`, { address: v.addr, abi: vaultAbi, functionName: "withdraw", args: [bal] }, v.addr);
      s[flag] = true;
    } catch (e) {
      log(`${v.name}: ${label} withdraw failed: ${String(e).split("\n")[0].slice(0, 200)}`);
    }
    save();
  }
}

async function sweep() {
  if (st.swept) return;
  for (const [w, name] of [[out, "outsider"], [out2, "second address"]] as const) {
    const bal = await pub.getBalance({ address: w.acct.address });
    const reserve = parseEther("0.000004");
    if (bal > reserve * 2n) await sendEth(w, `${name} returns leftover ETH to the deployer`, deployerAddr(), bal - reserve);
  }
  st.swept = true;
  save();
}

const done = () => VAULTS.every((v) => vs(v.addr).withdrawn && vs(v.addr).withdrawn2);

const depBal = await pub.getBalance({ address: deployerAddr() });
log(`deployer ${formatEther(depBal)} ETH (floor ${formatEther(DEPLOYER_FLOOR)}); outsider ${formatEther(await pub.getBalance({ address: out.acct.address }))} ETH`);
await prep();
const deadline = Date.now() + 6 * 3600_000;
while (!done() && Date.now() < deadline) {
  for (const v of VAULTS) {
    try {
      const s = vs(v.addr);
      if (!s.deposited || (v.native && !s.curatorDeposited)) {
        if (await windowOpen(v)) await doDeposits(v);
      } else if (!s.transferred) await doTransfer(v);
      await doWithdraw(v);
    } catch (e) {
      log(`${v.name}: loop error: ${String(e).split("\n")[0].slice(0, 200)}`);
    }
  }
  if (done()) break;
  if (process.env.REHEARSE === "1") {
    // nothing real to wait for: jump to just after the next epoch end
    const next = Math.min(...(await Promise.all(VAULTS.map(async (v) => Number(await read<bigint>(v.addr, vaultAbi, "epochStart")) + 3600 + KEEPER_GRACE + 1))));
    await waitUntil(next, "next epoch");
  } else await sleep(5_000);
}
await sweep();
log(done() ? "outsider run complete" : "outsider run stopped before every vault finished (see state file)");
log(`deployer ${formatEther(await pub.getBalance({ address: deployerAddr() }))} ETH`);
void ZERO;
