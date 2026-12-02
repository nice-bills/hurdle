"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { decodeEventLog, formatUnits, isAddress, maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useReadContract, useReadContracts } from "wagmi";
import { backedCuratorAbi, backedCuratorFactoryAbi, backedCuratorFactoryV9Abi, erc20Abi, factoryAbi, hurdleVaultFactoryV9Abi, vaultAbi } from "@/shared/abis";
import { ADDR, BACKED_FACTORY, BOND, CHAIN_ID, CREATE_IS_V9, POOL_KEY, V7_FACTORY, WETH_IS_0, txUrl } from "@/lib/chain";
import { useOverview, useVaultDetail } from "@/lib/hooks";
import { fmtEth, fmtNum, fmtToken, fmtUsd, short } from "@/lib/format";
import { bondToUsd, usdPerEthFromTick } from "@/lib/math";
import { TxStatus, useTx } from "@/lib/tx";
import type { PoolState, VaultSummary } from "@/lib/types";
import { PostBondForm, RebalanceForm } from "@/components/actions";
import { Address as Addr, Balance, Disclosure, Note, Skeleton, btn, inputCls } from "@/components/ui";
import { VaultNameField } from "@/components/vault-name-field";
import { useIsBacked } from "@/components/back-panel";
import { NAME_MAX, cleanName, pendingName, setPendingName } from "@/lib/vault-names";
import { IconArrow, IconCheck } from "@/components/icons";

type Params = { carry: string; minBond: string; dev: string; epoch: string; premium: string };
/** premium default: 2%/yr, from research/floor-premium.md (the cap is 5%; no rate makes an average curator whole) */
const DEFAULTS: Params = { carry: "20", minBond: "2", dev: "50", epoch: "3600", premium: "2" };

function validate(p: Params) {
  const carry = Math.round(Number(p.carry) * 100), minBond = Math.round(Number(p.minBond) * 100), dev = Math.round(Number(p.dev)), epoch = Math.round(Number(p.epoch)), premium = Math.round(Number(p.premium) * 100);
  const errs: Partial<Record<keyof Params, string>> = {};
  if (!(carry >= 0 && carry <= 5000)) errs.carry = "Between 0% and 50%.";
  if (!(minBond >= 100 && minBond <= 5000)) errs.minBond = "Between 1% and 50%.";
  if (!(dev > 0)) errs.dev = "Must be above 0.";
  else if (4 * dev > minBond) errs.dev = `4 × deviation must be ≤ minBond in bps (${minBond}): max ${Math.floor(minBond / 4)}.`;
  if (!(epoch >= 600)) errs.epoch = "At least 600 seconds.";
  if (CREATE_IS_V9 && !(premium >= 0 && premium <= 500)) errs.premium = "Between 0% and 5%.";
  return { carry, minBond, dev, epoch, premium, errs, ok: Object.keys(errs).length === 0 };
}

/** The vault this wallet just created, kept per curator so a failed navigation or a reload can't lose it. */
const SAVED = (curator: string) => `hurdle-created-vault:${curator.toLowerCase()}`;
const saveVault = (curator: string, vault: string) => { try { localStorage.setItem(SAVED(curator), vault.toLowerCase()); } catch { /* storage blocked */ } };
const loadVault = (curator: string) => { try { return localStorage.getItem(SAVED(curator)); } catch { return null; } };
const forgetVault = (curator: string) => { try { localStorage.removeItem(SAVED(curator)); } catch { /* ignore */ } };

/** Put the vault in the URL without a server round trip. Next syncs useSearchParams with history.*State, and the URL
 *  survives even if a later navigation fails (a deploy mid-flow used to drop ?vault on the recovery reload). */
function showVault(vault: string, push = false) {
  const url = `/create?vault=${vault}`;
  if (push) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}

/** No ?vault: a vault this wallet created but has not finished setting up (saved here, or found by the indexer). */
function useUnfinishedVault(address: string | undefined) {
  const { data } = useOverview();
  const [saved, setSaved] = useState<string | null>(null);
  useEffect(() => setSaved(address ? loadVault(address) : null), [address]);
  return useMemo(() => {
    if (!address) return null;
    const me = address.toLowerCase();
    const mine = (data?.vaults ?? []).filter((v) => v.curator.toLowerCase() === me);
    const unfinished = (v: VaultSummary) => !v.fired && (BigInt(v.bond) === 0n || BigInt(v.totalSupply) === 0n || BigInt(v.liquidity) === 0n);
    const savedRow = saved ? mine.find((v) => v.address.toLowerCase() === saved) : undefined;
    if (saved && (!savedRow || unfinished(savedRow))) return saved; // saved and not yet indexed, or indexed and unfinished
    const found = mine.filter(unfinished).sort((a, b) => (b.createdBlock ?? 0) - (a.createdBlock ?? 0))[0];
    return found ? found.address : null;
  }, [address, data, saved]);
}

export function CreateView() {
  const sp = useSearchParams();
  const vault = sp.get("vault");
  const { address } = useAccount();
  return (
    <div className="mx-auto max-w-[520px] pt-8 sm:pt-10">
      <h1 className="text-[28px] font-medium tracking-[-0.03em]">Create a vault</h1>
      {!(vault && isAddress(vault)) && <ResumeBanner />}
      <Steps vault={vault && isAddress(vault) ? vault : null} />
      {!address && (
        <div className="mt-6 [&>div]:w-full [&_button]:w-full [&_button]:text-center">
          <ConnectButton label="Connect wallet" showBalance={false} />
        </div>
      )}
    </div>
  );
}

function ResumeBanner() {
  const { address } = useAccount();
  const resume = useUnfinishedVault(address);
  if (!resume) return null;
  return (
    <div className="fade-in mt-5 flex items-center justify-between gap-3 rounded-2xl bg-surface p-3 pl-4">
      <div className="min-w-0 text-[15px] font-medium">Continue vault {short(resume)}</div>
      <button type="button" className={btn.primary} onClick={() => showVault(resume, true)}>
        Continue <IconArrow size={16} />
      </button>
    </div>
  );
}

const STEP_TITLES = ["Set the terms", "Post a bond", "First deposit", "Deploy a range"];
const BACKED_TITLES = ["Set the terms", "Back it", "First deposit", "Deploy a range"];

/** Progress: four equal segments. Done steps are solid, the current one is full ink, the rest are a visible track. */
function Dots({ at, titles = STEP_TITLES }: { at: number; titles?: string[] }) {
  return (
    <div className="mt-6 flex items-center gap-1.5" role="progressbar" aria-valuemin={1} aria-valuemax={4} aria-valuenow={Math.min(at + 1, 4)} aria-label={`Step ${Math.min(at + 1, 4)} of 4`}>
      {titles.map((t, i) => (
        <span key={t} className={`h-1.5 flex-1 rounded-full transition-colors duration-300 ${i === at ? "bg-ink" : i < at ? "bg-ink-2" : "bg-line-2"}`} />
      ))}
    </div>
  );
}

function Steps({ vault }: { vault: string | null }) {
  const q = useVaultDetail(vault);
  const d = vault ? q.data : undefined;
  const v = d?.vault;
  const { address } = useAccount();
  const bonded = v ? BigInt(v.bond) > 0n : false;
  const deposited = v ? BigInt(v.totalSupply) > 0n : false;
  const ranged = v ? BigInt(v.liquidity) > 0n : false;
  // a backed vault: its curator is a BackedCurator and the wallet is its operator
  const backed = useIsBacked(v?.address ?? "", v?.curator ?? "");
  const op = useReadContract({ chainId: CHAIN_ID, address: (v?.curator ?? ADDR.factory) as Address, abi: backedCuratorAbi, functionName: "operator", query: { enabled: backed } });
  const owner = backed ? (op.data as string | undefined) : v?.curator;
  const notCurator = v && address && owner && owner.toLowerCase() !== address.toLowerCase();
  const via = backed ? (v!.curator as Address) : undefined;
  const titles = backed ? BACKED_TITLES : STEP_TITLES;
  useEffect(() => { if (v && ranged && address && !notCurator) forgetVault(address); }, [v, ranged, address, notCurator]);
  const done = [Boolean(v), bonded, deposited, ranged];
  const at = vault && !v ? 0 : done.findIndex((x) => !x) === -1 ? 4 : done.findIndex((x) => !x);
  return (
    <div>
      <Dots at={at} titles={titles} />
      {at < 4 ? (
        <h2 className="mt-3 text-[17px] font-medium">
          <span className="text-ink-3">{at + 1}/4</span> {titles[at]}
        </h2>
      ) : null}
      {notCurator && <div className="mt-4"><Note tone="warn">Switch to the {backed ? "operator" : "curator"} wallet ({short(owner!)}) to continue.</Note></div>}
      <div key={at} className="fade-in mt-5">
        {at === 0 && (vault && q.isLoading ? <Skeleton className="h-48" /> : <CreateForm />)}
        {at === 1 && v && <PostBondForm vault={v} via={via} />}
        {at === 2 && v && d && <FirstDeposit v={v} pool={d.pool} via={via} />}
        {at === 3 && v && d && <RebalanceForm vault={v} pool={d.pool} onDone={() => q.refetch()} deployLabel="Deploy range" via={via} />}
        {at === 4 && v && (
          <div className="space-y-5">
            <div>
              <h2 className="text-[22px] font-medium tracking-[-0.02em]">Your vault is live</h2>
              <Addr value={v.address} className="mt-1 text-ink-2" />
            </div>
            {!notCurator && !v.builtin && !backed && <VaultNameField vault={v.address} current={v.label} initial={pendingName() || undefined} />}
            <Link href={`/vaults/${v.address}`} className={btn.primary + " w-full"}>Open vault</Link>
          </div>
        )}
      </div>
    </div>
  );
}

function NumField({ id, label, unit, value, onChange, err }: { id: string; label: string; unit: string; value: string; onChange: (s: string) => void; err?: string }) {
  return (
    <div>
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      <div className="relative mt-1.5">
        <input id={id} inputMode="decimal" aria-invalid={Boolean(err)} aria-describedby={err ? `${id}-h` : undefined} className={inputCls + (err ? " !border-bad" : "") + " pr-20"} value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9.]/g, ""))} />
        <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[13px] text-ink-2">{unit}</span>
      </div>
      {err && <p id={`${id}-h`} className="mt-1 text-[12.5px] text-bad">{err}</p>}
    </div>
  );
}

function CreateForm() {
  const tx = useTx("create");
  const { address } = useAccount();
  const { refetch } = useOverview();
  // created, but the receipt had no VaultCreated we could decode: never leave the user with nothing
  const [lost, setLost] = useState<{ hash: string; looking: boolean; miss: boolean } | null>(null);
  const findMine = async () => {
    if (!lost || !address) return;
    setLost({ ...lost, looking: true, miss: false });
    const r = await refetch();
    const me = address.toLowerCase();
    const v = (r.data?.vaults ?? []).filter((x) => x.curator.toLowerCase() === me).sort((a, b) => (b.createdBlock ?? 0) - (a.createdBlock ?? 0))[0];
    if (v) { saveVault(address, v.address); showVault(v.address); setLost(null); }
    else setLost({ ...lost, looking: false, miss: true });
  };
  const [p, setP] = useState<Params>(DEFAULTS);
  const [name, setName] = useState("");
  const [backable, setBackable] = useState(false);
  const [cut, setCut] = useState("20");
  const cutBps = Math.round(Number(cut) * 100);
  const cutOk = !backable || (cutBps >= 0 && cutBps <= 5000);
  const val = validate(p);
  const set = (k: keyof Params) => (s: string) => setP((x) => ({ ...x, [k]: s }));
  return (
    <div className="space-y-5">
      <div>
        <label htmlFor="c-name" className="text-[13px] font-medium">Name <span className="font-normal text-ink-3">(optional)</span></label>
        <input id="c-name" className={inputCls + " mt-1.5"} maxLength={NAME_MAX} placeholder="e.g. Steady ETH" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        <NumField id="c-carry" label="Carry" unit="%" value={p.carry} onChange={set("carry")} err={val.errs.carry} />
        <NumField id="c-bond" label="Bond floor" unit="% NAV" value={p.minBond} onChange={set("minBond")} err={val.errs.minBond} />
        <NumField id="c-epoch" label="Epoch" unit="seconds" value={p.epoch} onChange={set("epoch")} err={val.errs.epoch} />
      </div>
      {BACKED_FACTORY && (
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-[14px] font-medium">
            <input type="checkbox" checked={backable} onChange={(e) => setBackable(e.target.checked)} className="mt-1 accent-[var(--bar)]" />
            <span>Let others back this vault<span className="mt-0.5 block text-[12.5px] font-normal text-ink-2">Backers post the bond and share your carry. You pick the ranges.</span></span>
          </label>
          {backable && <NumField id="c-cut" label="Your cut of the carry" unit="%" value={cut} onChange={setCut} err={cutOk ? undefined : "Between 0% and 50%."} />}
        </div>
      )}
      {val.errs.dev && <Note tone="warn">Max tick deviation: {val.errs.dev}</Note>}
      <Disclosure label="Advanced">
        <NumField id="c-dev" label="Max tick deviation" unit="ticks" value={p.dev} onChange={set("dev")} err={val.errs.dev} />
        {CREATE_IS_V9 && <NumField id="c-premium" label="Floor premium" unit="%/yr" value={p.premium} onChange={set("premium")} err={val.errs.premium} />}
      </Disclosure>
      {address && <button
        className={btn.primary + " w-full sm:w-auto"}
        disabled={!val.ok || !cutOk || tx.busy}
        onClick={async () => {
          setPendingName(cleanName(name));
          if (backable && BACKED_FACTORY) {
            // the operator (you) picks ranges; the new BackedCurator is the vault's curator and anyone can back it
            const nm = cleanName(name) ? `Hurdle Backing: ${cleanName(name)}` : "Hurdle Backing";
            const brc = await tx.run("Create vault", CREATE_IS_V9
              ? { address: BACKED_FACTORY, abi: backedCuratorFactoryV9Abi, functionName: "create", args: [POOL_KEY, val.carry, val.minBond, val.dev, val.epoch, val.premium, address!, cutBps, nm] } as never
              : { address: BACKED_FACTORY, abi: backedCuratorFactoryAbi, functionName: "create", args: [POOL_KEY, val.carry, val.minBond, val.dev, val.epoch, address!, cutBps, nm] } as never);
            if (!brc) return;
            for (const log of brc.logs) {
              try {
                const ev = decodeEventLog({ abi: backedCuratorFactoryAbi, data: log.data, topics: log.topics });
                if (ev.eventName === "BackedCuratorCreated") {
                  const created = (ev.args as unknown as { vault: string }).vault;
                  if (address) saveVault(address, created);
                  showVault(created);
                  return;
                }
              } catch {}
            }
            setLost({ hash: brc.transactionHash, looking: false, miss: false });
            return;
          }
          const rc = await tx.run("Create vault", CREATE_IS_V9
            ? { address: V7_FACTORY, abi: hurdleVaultFactoryV9Abi, functionName: "create", args: [POOL_KEY, val.carry, val.minBond, val.dev, val.epoch, val.premium] } as never
            : { address: V7_FACTORY ?? ADDR.factory, abi: factoryAbi, functionName: "create", args: [POOL_KEY, val.carry, val.minBond, val.dev, val.epoch] });
          if (!rc) return;
          for (const log of rc.logs) {
            try {
              const ev = decodeEventLog({ abi: factoryAbi, data: log.data, topics: log.topics });
              if (ev.eventName === "VaultCreated") {
                const created = (ev.args as { vault: string }).vault;
                if (address) saveVault(address, created);
                showVault(created);
                return;
              }
            } catch {}
          }
          setLost({ hash: rc.transactionHash, looking: false, miss: false });
        }}
      >
        Create vault <IconArrow size={16} />
      </button>}
      <TxStatus state={tx.state} />
      {lost && (
        <Note tone="warn">
          The create transaction went through, but its receipt did not name the new vault.{" "}
          <a href={txUrl(lost.hash as `0x${string}`)} target="_blank" rel="noreferrer" className="font-mono underline">{short(lost.hash)}</a>
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" className={btn.ghost} disabled={lost.looking} onClick={findMine}>{lost.looking ? "Looking…" : "Find my vault"}</button>
            {lost.miss && <span className="text-[13px]">Not indexed yet. Try again in a few seconds.</span>}
          </span>
        </Note>
      )}
    </div>
  );
}

function FirstDeposit({ v, pool, via }: { v: VaultSummary; pool: PoolState; via?: Address }) {
  const tx = useTx("first-deposit");
  const { address } = useAccount();
  const [a0s, setA0] = useState("3000");
  const [a1s, setA1] = useState("1");
  const [recv, setRecv] = useState("");
  const toAmt = (s: string, dec: number) => { try { return s ? parseUnits(s as `${number}`, dec) : 0n; } catch { return 0n; } };
  // the form is labelled by token (mUSDC / mWETH); firstDeposit takes them in pool order (v5: WETH first)
  const a0 = toAmt(a0s, 6), a1 = toAmt(a1s, 18);
  const ordered = (u: bigint, w: bigint): [bigint, bigint] => (WETH_IS_0 ? [w, u] : [u, w]);
  const receiver = (recv && isAddress(recv) ? recv : address) as Address | undefined;
  const me = address ?? ADDR.factory;
  const r = useReadContracts({
    allowFailure: true,
    query: { enabled: Boolean(address), refetchInterval: 10_000 },
    contracts: [
      { chainId: CHAIN_ID, address: ADDR.usdc, abi: erc20Abi, functionName: "balanceOf", args: [me] },
      { chainId: CHAIN_ID, address: ADDR.weth, abi: erc20Abi, functionName: "balanceOf", args: [me] },
      { chainId: CHAIN_ID, address: ADDR.usdc, abi: erc20Abi, functionName: "allowance", args: [me, (via ?? v.address) as Address] },
      { chainId: CHAIN_ID, address: ADDR.weth, abi: erc20Abi, functionName: "allowance", args: [me, (via ?? v.address) as Address] },
    ],
  });
  const g = (i: number) => (r.data?.[i]?.status === "success" ? (r.data[i].result as bigint) : 0n);
  const [b0, b1, al0, al1] = [g(0), g(1), g(2), g(3)];
  const price = pool.twapTick != null ? usdPerEthFromTick(pool.twapTick, pool.wethIs0) : pool.price;
  const valueUsd = Number(a0) / 1e6 + (Number(a1) / 1e18) * price;
  const capUsd = bondToUsd(v.bondValue ?? v.bond, price) / (v.minBondBps / 1e4);
  const over = valueUsd > capUsd;
  const mints = [a0 > b0 && { t: ADDR.usdc, amt: a0 - b0 + 10n ** 6n }, a1 > b1 && { t: ADDR.weth, amt: a1 - b1 + 10n ** 16n }].filter(Boolean) as { t: Address; amt: bigint }[];
  const approvals = [a0 > al0 && ADDR.usdc, a1 > al1 && ADDR.weth].filter(Boolean) as Address[];
  const n = (verb: string, i: number, of: number) => (of > 1 ? `${verb} ${i + 1}/${of}…` : `${verb}…`);
  // one button: mint the test tokens that are short, approve, then firstDeposit; the card names each step
  const deposit = async () => {
    for (let i = 0; i < mints.length; i++)
      if (!(await tx.run(n("Minting", i, mints.length), { address: mints[i].t, abi: erc20Abi, functionName: "mint", args: [address!, mints[i].amt] }))) return void r.refetch();
    for (let i = 0; i < approvals.length; i++)
      if (!(await tx.run(n("Approving", i, approvals.length), { address: approvals[i], abi: erc20Abi, functionName: "approve", args: [(via ?? v.address) as Address, maxUint256] }))) return void r.refetch();
    await tx.run("Depositing…", { address: (via ?? v.address) as Address, abi: via ? backedCuratorAbi : vaultAbi, functionName: "firstDeposit", args: [...ordered(a0, a1), receiver!] } as never);
    r.refetch();
  };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="fd-0" className="text-[13px] font-medium">mUSDC</label>
          <input id="fd-0" inputMode="decimal" className={inputCls + " mt-1.5"} value={a0s} onChange={(e) => setA0(e.target.value.replace(/[^0-9.]/g, ""))} />
          {address && <Balance onPick={b0 > 0n ? () => setA0(formatUnits(b0, 6)) : undefined}>{fmtToken(b0, 6)}</Balance>}
        </div>
        <div>
          <label htmlFor="fd-1" className="text-[13px] font-medium">mWETH</label>
          <input id="fd-1" inputMode="decimal" className={inputCls + " mt-1.5"} value={a1s} onChange={(e) => setA1(e.target.value.replace(/[^0-9.]/g, ""))} />
          {address && <Balance onPick={b1 > 0n ? () => setA1(formatUnits(b1, 18)) : undefined}>{fmtEth(b1)}</Balance>}
        </div>
      </div>
      <div className="rows rounded-2xl bg-bg-2 px-4 text-[13.5px]">
        <div className="flex justify-between py-1.5"><span className="text-ink-2">Value</span><span className="num font-medium">{fmtUsd(valueUsd)}</span></div>
      </div>
      {!over && valueUsd > 0 && Math.abs((Number(a1) / 1e18) * price / valueUsd - 0.5) > 0.3 && (
        <Note tone="warn">Uneven mix: about {Math.round(((Number(a1) / 1e18) * price / valueUsd) * 100)}% of the value is WETH. Deploying a range swaps toward 50/50, and a thin pool may not absorb it. A closer to even mix deploys in one go.</Note>
      )}
      {over && <Note tone="warn">Too big for your bond: the most it can cover is {fmtUsd(capUsd)}. Lower the amounts or post more bond.</Note>}
      <button className={btn.primary + " w-full"} disabled={tx.busy || !receiver || over || a0 + a1 === 0n} onClick={deposit}>
        Deposit
      </button>
      <TxStatus state={tx.state} />
      <Disclosure label="Advanced">
        <div className="rows rounded-2xl bg-bg-2 px-4 text-[13.5px]">
          <div className="flex justify-between py-1.5"><span className="text-ink-2">ETH price (TWAP)</span><span className="num font-medium">${fmtNum(price, 0)}</span></div>
          <div className="flex justify-between py-1.5"><span className="text-ink-2">Capacity from bond</span><span className="num font-medium">{fmtUsd(capUsd)}</span></div>
        </div>
        <div>
          <label htmlFor="fd-r" className="text-[13px] font-medium">Shares go to</label>
          <input id="fd-r" className={inputCls + " mt-1.5 font-mono text-[13px]"} placeholder={address ?? "0x…"} value={recv} onChange={(e) => setRecv(e.target.value.trim())} />
          <p className="mt-1 text-[12.5px] text-ink-2">Default: you. Your own shares are not covered by your bond; another depositor&apos;s are.</p>
        </div>
      </Disclosure>
    </div>
  );
}
