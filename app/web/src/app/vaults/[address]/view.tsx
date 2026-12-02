"use client";

import Link from "next/link";
import { useState } from "react";
import { useVaultDetail } from "@/lib/hooks";
import { useReadContract } from "wagmi";
import { hurdleVaultV9Abi } from "@/shared/abis";
import { CHAIN_ID, txUrl } from "@/lib/chain";
import { ago, fmtDuration, fmtEth, fmtToken, fmtSignedBp, fmtSignedPct, fmtUsd, short, utc } from "@/lib/format";
import { UnitToggle, fmtBond, markPrice, money, moneyAlt, unitName, useUnit, type Unit } from "@/lib/unit";
import { KeeperRuns } from "@/components/keeper-runs";
import { usdPerEthFromSqrt, usdPerEthFromTick } from "@/lib/math";
import type { VaultDetail, VaultEvent } from "@/lib/types";
import { ActionPanel } from "@/components/actions";
import { BackedBadge } from "@/components/back-panel";
import { Legend, ParChart } from "@/components/par-chart";
import { RangeBar } from "@/components/range-bar";
import { Address, Chip, Disclosure, Note, Segmented, SignedValue, Skeleton, SourceBadge, StatusPill, Term, useNow } from "@/components/ui";
import { epochInfo, fmtPts, vaultName } from "@/components/vault-list";
import { useNameOverrides } from "@/lib/vault-names";
import { IconAlert, IconBack, IconExternal } from "@/components/icons";
import { Countdown, Flow } from "@/components/motion";
import { useAutoAnimate } from "@formkit/auto-animate/react";

type ChartView = "gap" | "level";

export function VaultView({ address }: { address: string }) {
  const { data, error, isLoading } = useVaultDetail(address);
  if (error && !data)
    return (
      <div className="py-16">
        <h1 className="mb-4 text-[clamp(1.9rem,4vw,2.4rem)] font-medium leading-tight tracking-[-0.04em]">Vault {short(address, 3)}</h1>
        <Note tone="bad">
          {/not a Hurdle vault/.test((error as Error).message)
            ? `${address} is not a vault created by the Hurdle factory.`
            : `Could not load this vault: ${(error as Error).message}`}
        </Note>
        <Link href="/vaults" className="mt-4 inline-block font-medium hover:underline">Back to vaults</Link>
      </div>
    );
  if (isLoading || !data) return <VaultSkeleton address={address} />;
  return <Loaded d={data} />;
}

type PageTab = "overview" | "activity" | "terms";

function Loaded({ d }: { d: VaultDetail }) {
  const v = d.vault;
  useNameOverrides();
  const now = useNow(1000);
  const e = epochInfo(v, now);
  const { unit } = useUnit();
  const price = markPrice(d.pool);
  const bondIsWeth = !d.pool.wethIs0; // vault NAV / bond / shares unit = token1 of ITS pool
  const fm = (wei: bigint | string | null | undefined) => money(wei, price, unit, 4, bondIsWeth);
  const cum = v.cumulative;
  // "vs par" = gap between the index lines in points of starting capital (the README / replay convention), in the chosen unit
  const depVsPar = cum ? (unit === "usd" ? cum.depositorUsd - cum.parUsd : cum.depositor - cum.par) : null;
  const stratVsPar = cum ? (unit === "usd" ? cum.strategyUsd - cum.parUsd : cum.strategy - cum.par) : null;
  const [view, setView] = useState<ChartView>("gap");
  const [tab, setTab] = useState<PageTab>("overview");

  return (
    <div className="pt-6 sm:pt-8">
      <header className="flex items-center gap-3">
        <Link href="/vaults" aria-label="Back to vaults" className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-surface text-ink transition-transform active:scale-95">
          <IconBack size={18} />
        </Link>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="truncate text-[28px] font-medium leading-tight tracking-[-0.03em]">{vaultName(v)}</h1>
            <BackedBadge vault={v.address} curator={v.curator} />
            {v.status !== "ACTIVE" && <StatusPill status={v.status} size="sm" />}
          </div>
          <Address value={v.address} className="text-ink-3" />
        </div>
      </header>

      {/* three numbers, nothing else above the fold */}
      <dl className="mt-6 grid grid-cols-3 gap-4">
        <Stat k="Deposits" v={fm(v.nav)} />
        <Stat k="You vs par" v={depVsPar != null ? <SignedValue v={depVsPar}>{fmtPts(depVsPar)}</SignedValue> : <span className="text-ink-3">new</span>} />
        <Stat k={<>Bond<Term t="bond" /></>} v={v.bondBps != null ? `${(v.bondBps / 100).toFixed(1)}%` : "–"} />
      </dl>
      {v.epochStart > 0 && !v.fired && v.status !== "FIRED" && (
        <p className="mt-3 text-[13px] text-ink-3" data-testid="next-settle">{e.due ? "Settling…" : <>Next settle in <Countdown sec={e.left} /></>}</p>
      )}

      {v.status === "FIRED" && <div className="mt-4"><Note tone="bad">Curator fired {v.firedAt ? utc(v.firedAt) : ""}. {v.parked ? "The vault now tracks par." : "Parking is not finished."}</Note></div>}
      {v.status === "FROZEN" && <div className="mt-4"><Note tone="warn">Deposits paused until the curator tops up the bond.</Note></div>}

      <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px] lg:gap-x-10">
        <aside className="lg:sticky lg:top-20 lg:col-start-2 lg:row-start-1 lg:self-start">
          <ActionPanel vault={v} pool={d.pool} />
        </aside>

        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          <div className="flex items-center justify-between gap-3">
            <Segmented
              tabs
              label="Vault sections"
              value={tab}
              onChange={setTab}
              options={[{ v: "overview", label: "Overview" }, { v: "activity", label: "Activity" }, { v: "terms", label: "Terms" }]}
            />
          </div>

          {tab === "overview" && (
            <div className="fade-in mt-5 space-y-8">
              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="text-[17px] font-medium">You vs par<Term t="par" /></h2>
                  <Segmented label="Chart" value={view} onChange={setView} options={[{ v: "gap", label: "Gap" }, { v: "level", label: "Return" }]} className="[&>button]:h-[30px] [&>button]:px-3" />
                </div>
                <SeriesChart d={d} unit={unit} bondIsWeth={bondIsWeth} view={view} />
                <Legend items={[{ label: "Par", kind: "par" }, { label: "You", kind: "solid", color: "var(--you)" }, { label: "Strategy", kind: "dash", color: "var(--ink-3)" }]} />
              </section>
              <section>
                <h2 className="mb-3 text-[17px] font-medium">Position</h2>
                <RangeBar lo={v.lo} hi={v.hi} tick={d.pool.tick} twapTick={d.pool.twapTick} liquidity={v.liquidity} wethIs0={d.pool.wethIs0} />
              </section>
            </div>
          )}

          {tab === "activity" && (
            <div className="fade-in mt-5 space-y-8">
              <section>
                <h2 className="mb-2 text-[17px] font-medium">Settlements</h2>
                <SettleHistory events={d.events} unit={unit} price={price} wethIs0={d.pool.wethIs0} />
              </section>
              <section>
                <h2 className="mb-2 text-[17px] font-medium">All events</h2>
                <EventFeed events={d.events} unit={unit} price={price} wethIs0={d.pool.wethIs0} />
              </section>
              {d.keeper.length > 0 && (
                <Disclosure label="Keeper runs">
                  <KeeperRuns runs={d.keeper} />
                </Disclosure>
              )}
            </div>
          )}

          {tab === "terms" && (
            <div className="fade-in mt-5 rows">
              <KV k="Curator" v={<Address value={v.curator} />} />
              {v.isV8 ? (
                <KV k="Carry" v={`${v.carryBps / 100}% of return above its own static range`} />
              ) : (
                <KV k="Carry above par" v={`${v.carryBps / 100}%`} />
              )}
              <KV k={<>Bond floor<Term t="floor" /></>} v={`${v.minBondBps / 100}% (fired below ${v.minBondBps / 200}%)`} />
              <KV k="Bond value" v={fm(v.bondValue)} />
              <KV k="Capacity" v={v.bondValue && v.minBondBps ? fm((BigInt(v.bondValue) * 10_000n) / BigInt(v.minBondBps)) : "–"} />
              {BigInt(v.deficit || "0") > 0n && <KV k="Paid out, not refilled" v={fm(v.deficit)} />}
              <KV k="Epoch" v={fmtDuration(v.epochSeconds)} />
              <KV k={e.due ? "Epoch over" : "Next settle"} v={v.fired ? "parked" : e.due ? "due now" : <Countdown sec={e.left} />} />
              <KV k="Strategy vs par" v={stratVsPar != null ? fmtPts(stratVsPar) : "–"} />
              <KV k="Shortfall paid · carry" v={unit === "usd" ? `${fmtUsd(v.totals.shortfallPaidUsd)} · ${fmtUsd(v.totals.carryUsd)}` : `${fmtBond(v.totals.shortfallPaid, bondIsWeth)} · ${fmtBond(v.totals.carry, bondIsWeth)} ${bondIsWeth ? "mWETH" : "mUSDC"}`} />
              <PremiumKV vault={v.address} known={v.premiumBps} />
              <KV k="Max tick deviation" v={`${v.maxTickDeviation}`} />
              <KV k="Rebalances this epoch" v={`${v.rebalancesThisEpoch} / 4`} />
              <div className="flex items-center justify-between gap-3 pt-3"><SourceBadge source={d.source} head={d.head} /><UnitToggle /></div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[13px] text-ink-2">{k}</dt>
      <dd className="num mt-1 truncate text-[20px] font-medium tracking-[-0.02em] sm:text-[24px]">{typeof v === "string" ? <Flow value={v} dim /> : v}</dd>
    </div>
  );
}

/** "Floor premium X%/yr" (v9 vaults only: older vaults have no premiumBps, so the row stays hidden). */
function PremiumKV({ vault, known }: { vault: string; known?: number | null }) {
  const r = useReadContract({ chainId: CHAIN_ID, address: vault as `0x${string}`, abi: hurdleVaultV9Abi, functionName: "premiumBps", query: { enabled: known == null, retry: false } });
  const bps = known ?? (r.data != null ? Number(r.data) : null);
  return bps == null ? null : <KV k="Floor premium" v={`${bps / 100}%/yr`} />;
}

function KV({ k, v }: { k: React.ReactNode; v: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-2 text-[13.5px]">
      <span className="text-ink-2">{k}</span>
      <span className="num text-right font-medium">{v}</span>
    </div>
  );
}

function SeriesChart({ d, unit, bondIsWeth, view }: { d: VaultDetail; unit: Unit; bondIsWeth: boolean; view: ChartView }) {
  const s = d.series;
  const now = useNow(1000);
  const e = epochInfo(d.vault, now);
  if (s.length < 2)
    return (
      <div className="grid h-[260px] place-items-center rounded-2xl bg-bg-2 px-6 text-center">
        <div>
          <div className="bar-hatch mx-auto mb-4 h-[2px] w-24" />
          <p className="font-semibold">No settlement yet</p>
          {!d.vault.fired && <p className="mt-1 text-[13.5px] text-ink-2">{e.due ? "Due now" : `First one in ${fmtDuration(e.left)}`}</p>}
        </div>
      </div>
    );
  const fired = s.find((p) => p.fired);
  const usd = unit === "usd";
  const pick = (p: (typeof s)[number]) => (usd ? { par: p.parUsd, strategy: p.strategyUsd, depositor: p.depositorUsd } : { par: p.par, strategy: p.strategy, depositor: p.depositor });
  const idx = s.map(pick);
  const u = unitName(unit, bondIsWeth);
  const when = (ts: number) => new Date(ts * 1000).toISOString().slice(11, 16);
  return (
    <div>
      {view === "gap" ? (
      <ParChart
        t={s.map((p) => p.ts)}
        height={300}
        dots={s.length < 40}
        ariaLabel={`Gap to par in points of starting capital, ${u}, at each settlement`}
        yTitle={`vs par, ${u} (points of starting capital)`}
        xTitle="settlement time, UTC"
        yFormat={(x) => fmtSignedPct(x, Math.abs(x) < 0.01 ? 2 : 1)}
        xFormat={when}
        markers={fired ? [{ t: fired.ts, label: "Fired", tone: "bad" }] : []}
        lines={[
          { id: "par0", label: "Par", values: idx.map(() => 0), color: "var(--bar)", kind: "par" },
          { id: "nav", label: "Strategy", values: idx.map((p) => p.strategy - p.par), color: "var(--ink-3)", kind: "dash" },
          { id: "dep", label: "Depositors", values: idx.map((p) => p.depositor - p.par), color: "var(--you)", kind: "solid" },
        ]}
        tooltip={(i) => (
          <div className="space-y-0.5">
            <div className="font-semibold">{utc(s[i].ts)}</div>
            <div className="num flex justify-between gap-4"><span className="text-ink-2">Depositors vs par</span>{fmtSignedPct(idx[i].depositor - idx[i].par, 3)}</div>
            <div className="num flex justify-between gap-4"><span className="text-ink-2">Strategy vs par</span>{fmtSignedPct(idx[i].strategy - idx[i].par, 3)}</div>
          </div>
        )}
      />
      ) : (
      <ParChart
        t={s.map((p) => p.ts)}
        height={300}
        dots={s.length < 40}
        ariaLabel={`Cumulative depositor, strategy and par value in ${u}, as return on starting capital, at each settlement`}
        yTitle={`return on starting capital, ${u}`}
        xTitle="settlement time, UTC"
        yFormat={(x) => fmtSignedPct(x, Math.abs(x) < 0.01 ? 2 : 1)}
        xFormat={when}
        markers={fired ? [{ t: fired.ts, label: "Fired", tone: "bad" }] : []}
        lines={[
          { id: "par", label: "Par", values: idx.map((p) => p.par - 1), color: "var(--bar)", kind: "par" },
          { id: "nav", label: "Strategy", values: idx.map((p) => p.strategy - 1), color: "var(--ink-3)", kind: "dash" },
          { id: "dep", label: "Depositors", values: idx.map((p) => p.depositor - 1), color: "var(--you)", kind: "solid" },
        ]}
        tooltip={(i) => (
          <div className="space-y-0.5">
            <div className="font-semibold">{utc(s[i].ts)} {s[i].kind === "rebase" ? "· deposit re-baseline" : ""}</div>
            <div className="num flex justify-between gap-4"><span className="text-ink-2">Par</span>{fmtSignedPct(idx[i].par - 1, 3)}</div>
            <div className="num flex justify-between gap-4"><span className="text-ink-2">Depositors</span>{fmtSignedPct(idx[i].depositor - 1, 3)}</div>
            <div className="num flex justify-between gap-4"><span className="text-ink-2">Strategy</span>{fmtSignedPct(idx[i].strategy - 1, 3)}</div>
            {i > 0 && <div className="num flex justify-between gap-4"><span className="text-ink-2">This epoch vs par</span><SignedValue v={s[i].vsPar}>{fmtSignedBp(s[i].vsPar)}</SignedValue></div>}
            <div className="num flex justify-between gap-4"><span className="text-ink-2">ETH (TWAP)</span>${s[i].price.toFixed(0)}</div>
          </div>
        )}
      />
      )}
    </div>
  );
}

const EV_LABEL: Record<string, string> = {
  Settled: "Settled", Fired: "Fired", Deposited: "Deposit", Withdrawn: "Withdrawal", Rebalanced: "Rebalanced",
  BondPosted: "Bond posted", SettlerPaid: "Settler paid", BondReclaimed: "Bond reclaimed", VaultCreated: "Vault created",
};

/** USD per ETH for an event: its own Settled price, else the Settled in the same tx, else the nearest settlement, else `fallback`. */
function eventPrice(e: VaultEvent, all: VaultEvent[], fallback: number, wethIs0: boolean): number {
  if (e.name === "Settled") return usdPerEthFromSqrt(String(e.args.sqrtPriceX96), wethIs0);
  const settled = all.filter((x) => x.name === "Settled");
  const same = settled.find((x) => x.tx === e.tx);
  const near = same ?? settled.reduce<VaultEvent | null>((b, x) => (!b || Math.abs(x.block - e.block) < Math.abs(b.block - e.block) ? x : b), null);
  return near ? usdPerEthFromSqrt(String(near.args.sqrtPriceX96), wethIs0) : fallback;
}

function describe(e: VaultEvent, unit: Unit, price: number, wethIs0: boolean): React.ReactNode {
  const a = e.args;
  const bondIsWeth = !wethIs0;
  const m = (wei: unknown) => money(String(wei), price, unit, 4, bondIsWeth);
  const sh = (x: unknown) => fmtBond(x as string, bondIsWeth); // shares are minted 1:1 in token1 units
  // amount0 / amount1 are in pool order: tell which token each is
  const pair = (a0: unknown, a1: unknown) => {
    const usdc = fmtToken(String(wethIs0 ? a1 : a0), 6), weth = fmtEth(String(wethIs0 ? a0 : a1));
    return `${usdc} mUSDC + ${weth} mWETH`;
  };
  switch (e.name) {
    case "Settled": {
      const nav = BigInt(String(a.nav)), bench = BigInt(String(a.bench));
      const beat = nav >= bench;
      const vs = Number(nav) / Math.max(1, Number(bench)) - 1;
      return (
        <>
          NAV {m(a.nav)} vs par {m(a.bench)} · <SignedValue v={vs}>{fmtSignedBp(vs)}</SignedValue>
          {beat ? (BigInt(String(a.take)) > 0n ? ` · curator take ${m(a.take)}` : "") : ` · bond paid ${m(a.shortfallPaid)}`}
          <span className="text-ink-2"> · ETH ${usdPerEthFromSqrt(String(a.sqrtPriceX96), wethIs0).toFixed(0)}</span>
        </>
      );
    }
    case "Fired": return <>bond {m(a.bond)} left at NAV {m(a.nav)}: parked passive</>;
    case "Deposited": return <>{short(String(a.owner))} · {sh(a.shares)} shares for {pair(a.amount0, a.amount1)}</>;
    case "Withdrawn": return <>{short(String(a.owner))} · {sh(a.shares)} shares → {pair(a.amount0, a.amount1)}</>;
    case "Rebalanced": {
      const p1 = usdPerEthFromTick(Number(a.tickLower), wethIs0), p2 = usdPerEthFromTick(Number(a.tickUpper), wethIs0);
      return <>range ${Math.min(p1, p2).toFixed(0)} – ${Math.max(p1, p2).toFixed(0)}</>;
    }
    case "BondPosted": return <>+{m(a.amount)} · bond {m(a.bond)}</>;
    case "SettlerPaid": return <>{short(String(a.settler))} earned {sh(a.shares)} shares</>;
    case "BondReclaimed": return <>{m(a.bondTokens)} + {sh(a.bondShares)} shares</>;
    case "VaultCreated": return <>by {short(String(a.curator))}</>;
    default: return null;
  }
}

/** The reference's transaction list: one row per hour, beat or missed, and what moved because of it. */
function SettleHistory({ events, unit, price, wethIs0 }: { events: VaultEvent[]; unit: Unit; price: number; wethIs0: boolean }) {
  const settled = events.filter((e) => e.name === "Settled").slice(0, 6);
  // AutoAnimate: a new settlement slides in at the top while the older rows move down
  const [list] = useAutoAnimate<HTMLUListElement>({ duration: 320, easing: "cubic-bezier(0.23, 1, 0.32, 1)" });
  if (!settled.length) return <p className="text-[14px] text-ink-2">No settlement yet.</p>;
  return (
    <ul ref={list} className="-my-1 divide-y divide-line">
      {settled.map((e) => {
        const a = e.args;
        const nav = BigInt(String(a.nav)), bench = BigInt(String(a.bench));
        const beat = nav >= bench;
        const vs = Number(nav) / Math.max(1, Number(bench)) - 1;
        const m = (wei: unknown) => money(String(wei), eventPrice(e, events, price, wethIs0), unit, 4, !wethIs0);
        const take = BigInt(String(a.take ?? "0"));
        return (
          <li key={e.tx + e.logIndex} className="flex items-center gap-3 py-2.5">
            <span aria-hidden className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${beat ? "bg-good-soft text-good" : "bg-bad-soft text-bad"}`}>
              {beat ? "↑" : "↓"}
            </span>
            <div className="min-w-0 flex-1">
              <div className="text-[14px] font-medium">{beat ? "Beat par" : "Missed par"}</div>
              <a href={txUrl(e.tx)} target="_blank" rel="noreferrer" className="num text-[12px] text-ink-2 hover:text-ink">{ago(e.ts)}</a>
            </div>
            <div className="text-right">
              <div className="num text-[14px] font-medium"><SignedValue v={vs}>{fmtSignedBp(vs)}</SignedValue></div>
              <Chip tone={beat ? "grey" : "bad"} className="num mt-0.5">{beat ? (take > 0n ? `carry ${m(a.take)}` : "no carry") : `bond paid ${m(a.shortfallPaid)}`}</Chip>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function EventFeed({ events, unit, price, wethIs0 }: { events: VaultEvent[]; unit: Unit; price: number; wethIs0: boolean }) {
  if (!events.length) return <p className="text-[14px] text-ink-2">No events yet.</p>;
  return (
    <ul className="rows -my-1 max-h-[460px] overflow-y-auto pr-1">
      {events.slice(0, 80).map((e) => {
        const bad = e.name === "Fired" || (e.name === "Settled" && BigInt(String(e.args.shortfallPaid ?? "0")) > 0n);
        return (
          <li key={e.tx + e.logIndex} className="flex gap-3 py-2.5 text-[13.5px]">
            <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${e.name === "Fired" ? "bg-bad" : bad ? "bg-bad/70" : e.name === "Settled" ? "bg-bar" : "bg-ink-3"}`} aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold">{e.name === "Fired" && <IconAlert size={13} className="mr-1 inline text-bad" />}{EV_LABEL[e.name] ?? e.name}</span>
                <a href={txUrl(e.tx)} target="_blank" rel="noreferrer" className="num inline-flex items-center gap-1 text-[12px] text-ink-2 hover:text-ink">
                  {ago(e.ts)} · #{e.block.toLocaleString("en-US")} <IconExternal size={11} />
                </a>
              </div>
              <div className="num mt-0.5 break-words text-ink-2">{describe(e, unit, eventPrice(e, events, price, wethIs0), wethIs0)}</div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function VaultSkeleton({ address }: { address: string }) {
  return (
    <div className="pt-8" aria-busy="true" aria-label="Loading vault">
      <Skeleton className="h-4 w-32" />
      {/* a real heading while data loads: never an empty page title for screen readers, tests or a slow connection */}
      <h1 className="mt-4 text-[clamp(1.9rem,4vw,2.4rem)] font-medium leading-tight tracking-[-0.04em] text-ink-3">Vault {short(address, 3)}</h1>
      <div className="mt-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-20" />)}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        <Skeleton className="h-[360px]" />
        <Skeleton className="h-[420px]" />
      </div>
    </div>
  );
}


