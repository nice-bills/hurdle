"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useMemo, useState, type ReactNode } from "react";
import { formatUnits, maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useBalance, useReadContracts } from "wagmi";
import { backedCuratorAbi, erc20Abi, vaultAbi } from "@/shared/abis";
import { ADDR, BOND, CHAIN_ID, isNativeVaultPool, MAX_REBALANCES, SETTLER_BOUNTY_BPS, TOKENS, maxUsableTick, minUsableTick } from "@/lib/chain";
import { fmtDuration, fmtEth, fmtToken, fmtUsd } from "@/lib/format";
import { alignTick, bondToUsd, tickFromUsd, usdPerEthFromTick } from "@/lib/math";
import { TxStatus, useTx } from "@/lib/tx";
import type { PoolState, VaultSummary } from "@/lib/types";
import { depositStatus } from "@/lib/deposit-status";
import { fmtBond, markPrice } from "@/lib/unit";
import { epochInfo } from "./vault-list";
import { RangeBar } from "./range-bar";
import { Disclosure, Note, Segmented, btn, inputCls, useNow } from "./ui";
import { IconBack } from "./icons";
import { VaultNameField } from "./vault-name-field";
import { BackPanel, useIsBacked } from "./back-panel";
import { Countdown } from "./motion";

type Tab = "deposit" | "withdraw" | "back" | "settle" | "curator";

/** 1.0 share = 1.0 token1 (shares are minted 1:1 in bond-unit wei); suggested deposit: 0.1 mWETH (v4) or 100 mUSDC (v5). */
const ONE_SHARE = 10n ** BigInt(BOND.decimals);
const SUGGEST_SHARES = BOND.symbol === "mWETH" ? ONE_SHARE / 10n : 100n * ONE_SHARE;
const SUGGEST_BOND = BOND.symbol === "mWETH" ? ONE_SHARE / 10n : 200n * ONE_SHARE;
/** An (amount0, amount1) pair in pool order, each with its own decimals and symbol. */
const ETH_TOKEN = { symbol: "ETH", decimals: 18 } as const;
const pairStr = (a0: bigint, a1: bigint, sep = " + ", t0: { symbol: string; decimals: number } = TOKENS.token0) =>
  `${fmtToken(a0, t0.decimals)} ${t0.symbol}${sep}${fmtToken(a1, TOKENS.token1.decimals)} ${TOKENS.token1.symbol}`;

function parseAmt(s: string, dec: number): bigint | null {
  if (!s.trim()) return null;
  try {
    const v = parseUnits(s.trim() as `${number}`, dec);
    return v > 0n ? v : null;
  } catch {
    return null;
  }
}

/** Reads everything the connected wallet needs for this vault. */
function useWalletState(vault: Address, native = false, spender: Address = vault) {
  const { address } = useAccount();
  const eth = useBalance({ address, chainId: CHAIN_ID, query: { enabled: native && Boolean(address), refetchInterval: 10_000 } });
  const me = address ?? ADDR.factory;
  const r = useReadContracts({
    allowFailure: true,
    query: { enabled: Boolean(address), refetchInterval: 10_000 },
    contracts: [
      { chainId: CHAIN_ID, address: TOKENS.token0.address, abi: erc20Abi, functionName: "balanceOf", args: [me] },
      { chainId: CHAIN_ID, address: TOKENS.token1.address, abi: erc20Abi, functionName: "balanceOf", args: [me] },
      { chainId: CHAIN_ID, address: TOKENS.token0.address, abi: erc20Abi, functionName: "allowance", args: [me, spender] },
      { chainId: CHAIN_ID, address: TOKENS.token1.address, abi: erc20Abi, functionName: "allowance", args: [me, spender] },
      { chainId: CHAIN_ID, address: vault, abi: vaultAbi, functionName: "balanceOf", args: [me] },
    ],
  });
  const v = (i: number) => (r.data?.[i]?.status === "success" ? (r.data[i].result as bigint) : 0n);
  // native vault: currency0 is ETH (balance from the wallet, no allowance, sent as msg.value)
  return { address, bal0: native ? (eth.data?.value ?? 0n) : v(0), bal1: v(1), allow0: native ? maxUint256 : v(2), allow1: v(3), shares: v(4), refetch: r.refetch, loaded: Boolean(r.data) };
}

export function ActionPanel({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const { address } = useAccount();
  const isCurator = Boolean(address && address.toLowerCase() === vault.curator.toLowerCase());
  const now = useNow(1000);
  const e = epochInfo(vault, now);
  const isBacked = useIsBacked(vault.address, vault.curator);
  const [tab, setTab] = useState<Tab>(isCurator ? "curator" : "deposit");
  const due = e.due && !vault.fired;
  const manage = tab === "settle" || tab === "curator";
  const pick = (t: Tab) => {
    setTab(t);
    try { (document.getElementById(`manage-${vault.address}`) as HTMLElement & { hidePopover?: () => void })?.hidePopover?.(); } catch {}
  };
  return (
    <div className="card">
      <div className="flex items-center gap-2 px-3 pt-3">
        {manage ? (
          <button type="button" onClick={() => setTab("deposit")} className="inline-flex h-10 items-center gap-1.5 rounded-full px-2 text-[14px] font-medium text-ink-2 hover:text-ink">
            <IconBack size={16} /> {tab === "settle" ? "Settle" : "Curator"}
          </button>
        ) : (
          <Segmented
            tabs
            label="Vault actions"
            value={tab}
            onChange={setTab}
            className="flex-1"
            options={[{ v: "deposit" as Tab, label: "Deposit" }, { v: "withdraw" as Tab, label: "Withdraw" }, ...(isBacked ? [{ v: "back" as Tab, label: "Back" }] : [])]}
          />
        )}
        <button
          type="button"
          popoverTarget={`manage-${vault.address}`}
          className="relative ml-auto inline-flex h-10 items-center gap-1.5 rounded-full bg-bg-2 px-3.5 text-[13.5px] font-medium text-ink-2 hover:text-ink"
        >
          Manage
          {due && <span className="h-1.5 w-1.5 rounded-full bg-you" aria-label="settle due" />}
        </button>
        <div id={`manage-${vault.address}`} popover="auto" className="m-auto w-[min(320px,calc(100vw-2rem))] rounded-2xl bg-surface p-2 text-[15px] text-ink shadow-[var(--shadow)] backdrop:bg-black/20">
          <button type="button" onClick={() => pick("settle")} className="flex w-full items-center justify-between rounded-xl px-3.5 py-3 text-left hover:bg-bg-2">
            Settle epoch {due ? <span className="text-[13px] text-you">due now</span> : <span className="num text-[13px] text-ink-3">in {fmtDuration(e.left)}</span>}
          </button>
          {isCurator && (
            <button type="button" onClick={() => pick("curator")} className="flex w-full items-center justify-between rounded-xl px-3.5 py-3 text-left hover:bg-bg-2">
              Curator tools <span className="text-[13px] text-ink-3">bond, range, name</span>
            </button>
          )}
        </div>
      </div>
      <div className="p-4 sm:p-5">
        {!address ? (
          <ConnectPrompt tab={tab} vault={vault} pool={pool} />
        ) : tab === "deposit" ? (
          <DepositPanel vault={vault} pool={pool} />
        ) : tab === "withdraw" ? (
          <WithdrawPanel vault={vault} pool={pool} />
        ) : tab === "back" ? (
          <BackPanel vault={vault} pool={pool} />
        ) : tab === "settle" ? (
          <SettlePanel vault={vault} />
        ) : (
          <CuratorPanel vault={vault} pool={pool} />
        )}
      </div>
    </div>
  );
}

function ConnectPrompt({ tab, vault, pool }: { tab: Tab; vault: VaultSummary; pool?: PoolState }) {
  const now = useNow(1000);
  const dep = tab === "deposit" ? depositStatus(vault, now, pool ? markPrice(pool) : 0) : null;
  return (
    <div className="space-y-4">
      {dep && (dep.tone === "info" ? <p className="px-1 text-[12.5px] text-ink-2">{dep.opensIn ?? dep.text}</p> : <Note tone={dep.tone}>{dep.text}</Note>)}
      <div className="[&>div]:w-full [&_button]:w-full [&_button]:text-center"><ConnectButton label="Connect wallet" showBalance={false} /></div>
    </div>
  );
}

function Row({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 text-[13.5px]">
      <span className="text-ink-2">{k}</span>
      <span className="num text-right font-medium">{v}</span>
    </div>
  );
}

function Field({ label, hint, children, id }: { label: string; hint?: ReactNode; children: ReactNode; id: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
        {hint && <span className="text-[12px] text-ink-2">{hint}</span>}
      </div>
      {children}
    </div>
  );
}

function Faucet() {
  const { address } = useAccount();
  const tx = useTx("faucet");
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        <button className={btn.ghost} disabled={tx.busy || !address} onClick={() => tx.run("Mint 10,000 mUSDC", { address: ADDR.usdc, abi: erc20Abi, functionName: "mint", args: [address!, 10_000n * 10n ** 6n] })}>
          Mint 10,000 mUSDC
        </button>
        <button className={btn.ghost} disabled={tx.busy || !address} onClick={() => tx.run("Mint 5 mWETH", { address: ADDR.weth, abi: erc20Abi, functionName: "mint", args: [address!, 5n * 10n ** 18n] })}>
          Mint 5 mWETH
        </button>
      </div>
      <TxStatus state={tx.state} className="mt-2" />
    </div>
  );
}

function DepositPanel({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const native = isNativeVaultPool(vault.poolId);
  const t0 = native ? ETH_TOKEN : TOKENS.token0;
  const w = useWalletState(vault.address as Address, native);
  const tx = useTx("deposit");
  const now = useNow(1000);
  const e = epochInfo(vault, now);
  const [amt, setAmt] = useState("");
  const shares = parseAmt(amt, BOND.decimals); // shares are minted 1:1 in token1 units
  const supply = BigInt(vault.totalSupply || "0");
  const nav = vault.nav ? BigInt(vault.nav) : 0n;
  const quote = useReadContracts({
    allowFailure: true,
    query: { enabled: Boolean(shares && supply > 0n), refetchInterval: 12_000 },
    contracts: [{ chainId: CHAIN_ID, address: vault.address as Address, abi: vaultAbi, functionName: "previewDeposit", args: [shares ?? 0n] }],
  });
  const q = quote.data?.[0]?.status === "success" ? (quote.data[0].result as readonly [bigint, bigint]) : null;
  const max0 = q ? q[0] + q[0] / 100n + 1n : 0n;
  const max1 = q ? q[1] + q[1] / 100n + 1n : 0n;
  const valueWei = shares && supply > 0n ? (shares * nav) / supply : 0n;
  const bondValue = BigInt(vault.bondValue ?? vault.bond ?? "0");
  const capNav = vault.minBondBps > 0 ? (bondValue * 10_000n) / BigInt(vault.minBondBps) : 0n;
  const roomShares = nav > 0n && capNav > nav ? ((capNav - nav) * supply) / nav : 0n;

  const status = depositStatus(vault, now, markPrice(pool));
  // capacity only matters once the vault has started and the amount is over it
  const overCap = supply > 0n && vault.status !== "FROZEN" && !vault.fired && shares != null && roomShares < shares;
  const blocked = Boolean(status?.blocked) || overCap;
  const need0 = q ? q[0] > w.bal0 : false, need1 = q ? q[1] > w.bal1 : false;
  const approve0 = q ? w.allow0 < max0 : false, approve1 = q ? w.allow1 < max1 : false;

  // one button: approve what is missing, then deposit; the card shows "Approving 1/2…" then "Depositing…"
  const deposit = async () => {
    const approvals = [approve0 && TOKENS.token0.address, approve1 && TOKENS.token1.address].filter(Boolean) as Address[];
    for (let i = 0; i < approvals.length; i++) {
      const rc = await tx.run(approvals.length > 1 ? `Approving ${i + 1}/${approvals.length}…` : "Approving…", { address: approvals[i], abi: erc20Abi, functionName: "approve", args: [vault.address as Address, maxUint256] });
      if (!rc) return void w.refetch();
    }
    const rc = await tx.run("Depositing…", { address: vault.address as Address, abi: vaultAbi, functionName: "deposit", args: [shares!, max0, max1], value: native ? max0 : undefined });
    if (rc) setAmt("");
    w.refetch();
  };

  return (
    <div className="space-y-4">
      {status?.blocked && !status.opensIn && (status.tone === "info" ? <p className="px-1 text-[12.5px] text-ink-2">{status.text}</p> : <Note tone={status.tone}>{status.text}</Note>)}
      <Field id="dep-amt" label="Shares" hint={supply > 0n ? <button type="button" className="underline-offset-2 hover:underline" onClick={() => setAmt(formatUnits(roomShares > 0n && roomShares < ONE_SHARE ? roomShares : SUGGEST_SHARES, BOND.decimals))}>use {roomShares > 0n && roomShares < ONE_SHARE ? "max" : formatUnits(SUGGEST_SHARES, BOND.decimals)}</button> : undefined}>
        <input id="dep-amt" inputMode="decimal" placeholder={formatUnits(SUGGEST_SHARES, BOND.decimals)} className={inputCls} value={amt} onChange={(x) => setAmt(x.target.value.replace(/[^0-9.]/g, ""))} />
      </Field>
      <div className="rows rounded-2xl bg-bg-2 px-3">
        <Row k="You pay" v={q ? pairStr(q[0], q[1], " + ", t0) : quote.isFetching ? "quoting…" : "–"} />
        <Row k="Balance" v={pairStr(w.bal0, w.bal1, " · ", t0)} />
      </div>
      {overCap && <Note tone="warn">Too big: the vault has room for about {fmtBond(roomShares)} more shares right now.</Note>}
      {(need0 || need1) && <Note tone="info">Not enough {need0 && need1 ? `${t0.symbol} and ${TOKENS.token1.symbol}` : need0 ? t0.symbol : TOKENS.token1.symbol}.{native && need0 ? " Get Unichain Sepolia ETH from a faucet." : ""}</Note>}
      {(need0 || need1) && !(native && need0 && !need1) && <Faucet />}
      <button className={btn.primary + " w-full"} disabled={tx.busy || !shares || !q || blocked || need0 || need1} onClick={deposit}>
        {status?.opensIn ?? (!shares ? "Enter shares" : blocked ? "Deposit unavailable" : "Deposit")}
      </button>
      <TxStatus state={tx.state} />
      <Disclosure>
        <div className="rows rounded-2xl bg-bg-2 px-3">
          <Row k="Value at NAV" v={shares ? `${fmtUsd(bondToUsd(valueWei, markPrice(pool)))} · ${fmtBond(valueWei)} ${BOND.symbol}` : "–"} />
          <Row k="Max with 1% slack" v={q ? `${fmtToken(max0, t0.decimals)} + ${fmtToken(max1, TOKENS.token1.decimals)}` : "–"} />
          <Row k="Deposit window" v={e.windowOpen ? (e.due ? "open (settles first)" : `${fmtDuration(e.windowLeft)} left`) : `opens in ${fmtDuration(e.left)}`} />
        </div>
        {!(need0 || need1) && <Faucet />}
      </Disclosure>
    </div>
  );
}

function WithdrawPanel({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const w = useWalletState(vault.address as Address);
  const tx = useTx("withdraw");
  const [amt, setAmt] = useState("");
  const shares = parseAmt(amt, BOND.decimals);
  const supply = BigInt(vault.totalSupply || "0");
  const nav = vault.nav ? BigInt(vault.nav) : 0n;
  const myValue = supply > 0n ? (w.shares * nav) / supply : 0n;
  const quote = useReadContracts({
    allowFailure: true,
    query: { enabled: Boolean(shares && supply > 0n), refetchInterval: 12_000 },
    contracts: [{ chainId: CHAIN_ID, address: vault.address as Address, abi: vaultAbi, functionName: "previewWithdraw", args: [shares ?? 0n] }],
  });
  const q = quote.data?.[0]?.status === "success" ? (quote.data[0].result as readonly [bigint, bigint]) : null;
  const tooMuch = shares != null && shares > w.shares;
  return (
    <div className="space-y-4">
      <Field id="wd-amt" label="Shares" hint={<button type="button" className="hover:underline" onClick={() => setAmt(formatUnits(w.shares, BOND.decimals))}>max</button>}>
        <input id="wd-amt" inputMode="decimal" placeholder="0.0" className={inputCls} value={amt} onChange={(x) => setAmt(x.target.value.replace(/[^0-9.]/g, ""))} />
      </Field>
      <div className="rows rounded-2xl bg-bg-2 px-3">
        <Row k="You receive" v={q ? pairStr(q[0], q[1], " + ", isNativeVaultPool(vault.poolId) ? ETH_TOKEN : TOKENS.token0) : "–"} />
        <Row k="Your shares" v={`${fmtBond(w.shares)} · ${fmtUsd(bondToUsd(myValue, markPrice(pool)))}`} />
      </div>
      {tooMuch && <Note tone="warn">You only have {fmtBond(w.shares)} shares.</Note>}
      <button
        className={btn.primary + " w-full"}
        disabled={tx.busy || !shares || tooMuch}
        onClick={async () => {
          const rc = await tx.run("Withdraw", { address: vault.address as Address, abi: vaultAbi, functionName: "withdraw", args: [shares!] });
          if (rc) setAmt("");
          w.refetch();
        }}
      >
        {!shares ? "Enter shares" : "Withdraw"}
      </button>
      <TxStatus state={tx.state} />
      <Disclosure>
        <div className="rows rounded-2xl bg-bg-2 px-3">
          <Row k="Share of vault" v={supply > 0n ? `${(Number((w.shares * 1_000_000n) / supply) / 10_000).toFixed(2)}%` : "–"} />
          <Row k="Value at NAV" v={`${fmtBond(myValue)} ${BOND.symbol}`} />
        </div>
        <p className="px-1 text-[12.5px] leading-relaxed text-ink-2">Paid in kind, never blocked. Leaving mid-epoch gives up this epoch&apos;s par guarantee.</p>
      </Disclosure>
    </div>
  );
}

function SettlePanel({ vault }: { vault: VaultSummary }) {
  const tx = useTx("settle");
  const now = useNow(1000);
  const e = epochInfo(vault, now);
  const needsPark = vault.fired && !vault.parked;
  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-bg-2 p-4 text-center">
        <div className="text-[12.5px] text-ink-2">{e.due ? "Epoch ended" : "Epoch ends in"}</div>
        <div className={`tnum mt-1 text-[28px] font-semibold tracking-tight ${e.due ? "text-you" : ""}`}>{e.due ? "Settle now" : <Countdown sec={e.left} />}</div>
      </div>
      <button className={btn.primary + " w-full"} disabled={tx.busy || !e.due} onClick={() => tx.run("Settle", { address: vault.address as Address, abi: vaultAbi, functionName: "settle", args: [] })}>
        {e.due ? "Settle epoch" : `Settle opens in ${fmtDuration(e.left)}`}
      </button>
      {needsPark && (
        <div className="space-y-2 border-t border-line pt-4">
          <p className="text-[13.5px] text-ink-2">This fired vault is not fully parked yet. Anyone can finish it.</p>
          <button className={btn.ghost + " w-full"} disabled={tx.busy} onClick={() => tx.run("Finish parking", { address: vault.address as Address, abi: vaultAbi, functionName: "rebalance", args: [0, 0] })}>
            Finish parking
          </button>
        </div>
      )}
      <TxStatus state={tx.state} />
      <Disclosure label="How settle works">
      <p className="px-1 text-[13px] leading-relaxed text-ink-2">
        <b className="font-semibold text-ink">settle()</b> is permissionless. It compares NAV with par: below par the bond pays depositors, above par the
        bond refills and the curator earns carry. If you are not the curator and the vault beat par, you receive{" "}
        <b className="font-semibold text-ink">{SETTLER_BOUNTY_BPS / 100}% of the carry</b> as shares (minted from the curator&apos;s cut, never from depositors).
      </p>
      </Disclosure>
    </div>
  );
}

function gate(vault: VaultSummary, pool: PoolState) {
  const dev = vault.maxTickDeviation;
  const near = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) <= dev;
  const checks = [
    { ok: near(pool.tick, pool.twap10Tick), label: `Spot vs 10-min TWAP`, d: pool.twap10Tick != null ? pool.tick - pool.twap10Tick : null, lim: dev },
    { ok: near(pool.tick, pool.referenceTick), label: `Spot vs block-open`, d: pool.referenceTick != null ? pool.tick - pool.referenceTick : null, lim: dev },
    { ok: near(pool.referenceTick, pool.twap10Tick), label: `Block-open vs 10-min TWAP`, d: pool.referenceTick != null && pool.twap10Tick != null ? pool.referenceTick - pool.twap10Tick : null, lim: dev },
    { ok: pool.twap10Tick != null && pool.twapTick != null && Math.abs(pool.twap10Tick - pool.twapTick) <= MAX_REBALANCES * dev, label: `10-min vs 30-min TWAP`, d: pool.twap10Tick != null && pool.twapTick != null ? pool.twap10Tick - pool.twapTick : null, lim: MAX_REBALANCES * dev },
  ];
  return { checks, ok: checks.every((c) => c.ok) };
}

export function GateStatus({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const g = gate(vault, pool);
  return (
    <div className="rounded-2xl bg-bg-2 p-3">
      <div className="mb-2 flex items-center justify-between text-[13px]">
        <span className="font-semibold">TWAP gate</span>
        <span className={g.ok ? "text-good" : "text-bad"}>{g.ok ? "passing" : "failing (PriceDeviation)"}</span>
      </div>
      <ul className="space-y-1 text-[12.5px]">
        {g.checks.map((c) => (
          <li key={c.label} className="num flex justify-between gap-2">
            <span className="text-ink-2">{c.label}</span>
            <span className={c.ok ? "text-good" : "text-bad"}>{c.d == null ? "n/a" : `${c.d > 0 ? "+" : ""}${c.d} ticks`} / ±{c.lim}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const PRESETS = [
  { id: "2", label: "±2%", w: 0.02 },
  { id: "5", label: "±5%", w: 0.05 },
  { id: "10", label: "±10%", w: 0.1 },
  { id: "25", label: "±25%", w: 0.25 },
  { id: "full", label: "Full", w: null },
] as const;

export function rangeForPreset(w: number | null, tick: number, spacing: number = 10) {
  if (w == null) return { lo: minUsableTick(), hi: maxUsableTick() };
  const p = usdPerEthFromTick(tick);
  // which price bound is the lower tick depends on the token order (v5: higher price = higher tick)
  const t1 = tickFromUsd(p * (1 + w)), t2 = tickFromUsd(p * (1 - w));
  return { lo: alignTick(Math.min(t1, t2), spacing, "floor"), hi: alignTick(Math.max(t1, t2), spacing, "ceil") };
}

/** `via`: the vault's curator is a BackedCurator at this address; the operator's rebalance goes through it. */
export function RebalanceForm({ vault, pool, onDone, deployLabel = "Rebalance", via }: { vault: VaultSummary; pool: PoolState; onDone?: () => void; deployLabel?: string; via?: Address }) {
  const tx = useTx("rebalance");
  const spacing = 10;
  const [preset, setPreset] = useState<string>("10");
  const [pLo, setPLo] = useState("");
  const [pHi, setPHi] = useState("");
  const [guard, setGuard] = useState(true);
  const range = useMemo(() => {
    if (preset !== "custom") return rangeForPreset(PRESETS.find((p) => p.id === preset)?.w ?? null, pool.tick, spacing);
    const a = Number(pLo), b = Number(pHi);
    if (!(a > 0 && b > a)) return null;
    const t1 = tickFromUsd(a), t2 = tickFromUsd(b);
    return { lo: alignTick(Math.min(t1, t2), spacing, "floor"), hi: alignTick(Math.max(t1, t2), spacing, "ceil") };
  }, [preset, pLo, pHi, pool.tick]);
  const g = gate(vault, pool);
  const left = MAX_REBALANCES - vault.rebalancesThisEpoch;
  const blockers: string[] = [];
  if (!vault.fired && vault.status === "FROZEN") blockers.push("Post bond first: it is below the floor.");
  if (!vault.fired && left <= 0) blockers.push("All 4 rebalances are used this epoch.");
  if (BigInt(vault.totalSupply || "0") === 0n) blockers.push("Make the first deposit first.");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((p) => (
          <button key={p.id} type="button" onClick={() => setPreset(p.id)} className={`rounded-full px-3 py-1.5 text-[13px] font-medium ${preset === p.id ? "bg-ink text-bg" : "bg-bg-2 hover:bg-bg-3"}`}>
            {p.label}
          </button>
        ))}
        <button type="button" onClick={() => setPreset("custom")} className={`rounded-full px-3 py-1.5 text-[13px] font-medium ${preset === "custom" ? "bg-ink text-bg" : "bg-bg-2 hover:bg-bg-3"}`}>
          Custom
        </button>
      </div>
      {preset === "custom" && (
        <div className="grid grid-cols-2 gap-2">
          <Field id="rb-lo" label="Min price (USDC/ETH)">
            <input id="rb-lo" inputMode="decimal" className={inputCls} value={pLo} placeholder={String(Math.round(pool.price * 0.9))} onChange={(e) => setPLo(e.target.value.replace(/[^0-9.]/g, ""))} />
          </Field>
          <Field id="rb-hi" label="Max price (USDC/ETH)">
            <input id="rb-hi" inputMode="decimal" className={inputCls} value={pHi} placeholder={String(Math.round(pool.price * 1.1))} onChange={(e) => setPHi(e.target.value.replace(/[^0-9.]/g, ""))} />
          </Field>
        </div>
      )}
      <RangeBar lo={vault.lo} hi={vault.hi} tick={pool.tick} twapTick={pool.twap10Tick} preview={range} liquidity={vault.liquidity} wethIs0={pool.wethIs0} />
      {range && <p className="num text-[13px] text-ink-2">New range ${Math.min(usdPerEthFromTick(range.lo), usdPerEthFromTick(range.hi)).toFixed(0)} – ${Math.max(usdPerEthFromTick(range.lo), usdPerEthFromTick(range.hi)).toFixed(0)}</p>}
      {blockers.map((b) => <Note key={b} tone="warn">{b}</Note>)}
      {!blockers.length && !g.ok && <Note tone="warn">The price moved too fast: a rebalance now would revert. Try again in a few minutes.</Note>}
      <button
        className={btn.primary + " w-full"}
        disabled={tx.busy || !range || blockers.length > 0}
        onClick={async () => {
          const rc = await tx.run("Rebalance", {
            address: (via ?? vault.address) as Address,
            abi: via ? backedCuratorAbi : vaultAbi,
            functionName: "rebalance",
            args: guard ? [range!.lo, range!.hi, 200] : [range!.lo, range!.hi],
          } as never);
          if (rc) onDone?.();
        }}
      >
        {deployLabel}
      </button>
      <TxStatus state={tx.state} />
      {tx.state.phase === "failed" && tx.state.error?.name === "RebalanceIncomplete" && range && (
        <button
          className={btn.ghost + " w-full"}
          disabled={tx.busy}
          onClick={async () => {
            // same range without the idle guard: what the pool can absorb goes in, the rest stays idle (still counted in NAV)
            const rc = await tx.run("Deploy anyway", {
              address: (via ?? vault.address) as Address,
              abi: via ? backedCuratorAbi : vaultAbi,
              functionName: "rebalance",
              args: [range.lo, range.hi],
            } as never);
            if (rc) onDone?.();
          }}
        >
          Deploy anyway, leave the rest idle
        </button>
      )}
      <Disclosure label="Advanced">
        {range && <p className="num px-1 text-[12.5px] text-ink-2">Ticks {range.lo} → {range.hi} (spacing {spacing}) · {left} of {MAX_REBALANCES} rebalances left this epoch</p>}
        <GateStatus vault={vault} pool={pool} />
        <label className="flex items-start gap-2 px-1 text-[13px]">
          <input type="checkbox" checked={guard} onChange={(e) => setGuard(e.target.checked)} className="mt-0.5 accent-[var(--bar)]" />
          <span>Revert if more than 2% of NAV stays idle (front-run guard)</span>
        </label>
      </Disclosure>
    </div>
  );
}

/** `via`: the curator is a BackedCurator: the bond goes in through its `back()` (hBACK minted to the caller). */
export function PostBondForm({ vault, onDone, via }: { vault: VaultSummary; onDone?: () => void; via?: Address }) {
  const w = useWalletState(vault.address as Address, false, via);
  const tx = useTx("post-bond");
  const nav = vault.nav ? BigInt(vault.nav) : 0n;
  const bv = BigInt(vault.bondValue ?? vault.bond ?? "0");
  const toFloor = (nav * BigInt(vault.minBondBps)) / 10_000n;
  const suggest = nav > 0n ? ((nav * BigInt(vault.minBondBps) * 3n) / 2n / 10_000n > bv ? (nav * BigInt(vault.minBondBps) * 3n) / 2n / 10_000n - bv : 0n) : SUGGEST_BOND;
  const [amt, setAmt] = useState("");
  const v = parseAmt(amt, BOND.decimals);
  const needApprove = v != null && w.allow1 < v;
  const post = async () => {
    if (needApprove) {
      const ok = await tx.run("Approving…", { address: BOND.address, abi: erc20Abi, functionName: "approve", args: [(via ?? vault.address) as Address, maxUint256] });
      if (!ok) return void w.refetch();
    }
    const rc = await tx.run(via ? "Backing…" : "Posting bond…", via
      ? { address: via, abi: backedCuratorAbi, functionName: "back", args: [v!] } as never
      : { address: vault.address as Address, abi: vaultAbi, functionName: "postBond", args: [v!] });
    if (rc) { setAmt(""); onDone?.(); }
    w.refetch();
  };
  return (
    <div className="space-y-3">
      <Field id="bond-amt" label={`Bond (${BOND.symbol})`} hint={suggest > 0n ? <button type="button" className="hover:underline" onClick={() => setAmt(formatUnits(suggest, BOND.decimals))}>use {fmtBond(suggest)}</button> : undefined}>
        <input id="bond-amt" inputMode="decimal" className={inputCls} placeholder={formatUnits(SUGGEST_BOND, BOND.decimals)} value={amt} onChange={(e) => setAmt(e.target.value.replace(/[^0-9.]/g, ""))} />
      </Field>
      <div className="rows rounded-2xl bg-bg-2 px-3">
        <Row k="Bond now" v={`${fmtBond(bv)} ${BOND.symbol}`} />
        <Row k="Balance" v={`${fmtBond(w.bal1)} ${BOND.symbol}`} />
      </div>
      {v != null && v > w.bal1 && (
        <>
          <Note tone="info">Not enough {BOND.symbol}.</Note>
          <Faucet />
        </>
      )}
      <button className={btn.primary + " w-full"} disabled={tx.busy || !v || v > w.bal1 || vault.fired} onClick={post}>
        {vault.fired ? "Fired: no bond needed" : via ? "Back this vault" : "Post bond"}
      </button>
      <TxStatus state={tx.state} />
      {nav > 0n && (
        <Disclosure>
          <div className="rows rounded-2xl bg-bg-2 px-3">
            <Row k="Floor at current NAV" v={`${fmtBond(toFloor)} ${BOND.symbol}`} />
            <Row k="Suggested (1.5× floor)" v={`${fmtBond(suggest)} ${BOND.symbol}`} />
          </div>
        </Disclosure>
      )}
    </div>
  );
}

function CuratorPanel({ vault, pool }: { vault: VaultSummary; pool: PoolState }) {
  const tx = useTx("curator");
  const now = useNow(1000);
  const canReclaim = vault.fired && vault.parked && now >= vault.firedAt + vault.epochSeconds;
  return (
    <div className="space-y-6">
      {vault.fired ? (
        <div className="space-y-3">
          <Note tone="bad">
            You were fired at {new Date(vault.firedAt * 1000).toUTCString().slice(5, 22)} UTC. The vault is {vault.parked ? "parked full range" : "being parked"}.
            One epoch after firing you can reclaim what is left of the bond.
          </Note>
          <button className={btn.primary + " w-full"} disabled={tx.busy || !canReclaim} onClick={() => tx.run("Reclaim bond", { address: vault.address as Address, abi: vaultAbi, functionName: "reclaimBond", args: [] })}>
            {canReclaim ? "Reclaim bond" : !vault.parked ? "Reclaim after parking completes" : `Reclaim in ${fmtDuration(vault.firedAt + vault.epochSeconds - now)}`}
          </button>
          <TxStatus state={tx.state} />
        </div>
      ) : (
        <>
          {!vault.builtin && (
            <section>
              <h3 className="mb-3 text-[14px] font-semibold">Name</h3>
              <VaultNameField vault={vault.address} current={vault.label} />
            </section>
          )}
          <section className={vault.builtin ? "" : "border-t border-line pt-5"}>
            <h3 className="mb-3 text-[14px] font-semibold">Post bond</h3>
            <PostBondForm vault={vault} />
          </section>
          <section className="border-t border-line pt-5">
            <h3 className="mb-3 text-[14px] font-semibold">Rebalance</h3>
            <RebalanceForm vault={vault} pool={pool} />
          </section>
        </>
      )}
    </div>
  );
}
