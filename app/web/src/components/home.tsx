"use client";

import Link from "next/link";
import { useOverview } from "@/lib/hooks";
import { markPrice } from "@/lib/unit";
import { VaultList, VaultListSkeleton } from "./vault-list";
import { Note, Term, btn } from "./ui";
import { IconArrow } from "./icons";
import { HeroRace } from "./hero-race";

/** Home: one number (how often curators cleared par), one sentence, two actions, the vault list. */
export function HomeView() {
  const { data, error } = useOverview();
  const t = data?.vaults.reduce((a, v) => ({ beats: a.beats + v.totals.beats, n: a.n + v.totals.settlements }), { beats: 0, n: 0 });
  const pct = t && t.n ? Math.round((t.beats / t.n) * 100) : null;
  return (
    <div className="pt-10 sm:pt-14">
      <section className="max-w-[640px]">
        <h1 className="num text-[56px] font-medium leading-none tracking-[-0.04em] sm:text-[72px]">
          {pct != null ? `${pct}%` : <span className="text-ink-3">–%</span>}
        </h1>
        <p className="mt-4 text-[17px] leading-snug text-ink-2">
          of hourly settlements beat par<Term t="par" />. When a curator misses, their bond<Term t="bond" /> pays you.
        </p>
        <div className="mt-6 flex gap-2.5">
          <Link href="/vaults" className={btn.primary}>Deposit <IconArrow size={16} /></Link>
          <Link href="/create" className={btn.ghost + " h-12"}>Create vault</Link>
        </div>
      </section>

      <section className="mt-10" aria-labelledby="live-race">
        <h2 id="live-race" className="text-[17px] font-medium">Live on testnet</h2>
        <HeroRace embedded />
      </section>

      <section className="mt-12" aria-label="Vaults">
        {data ? <VaultList vaults={data.vaults} price={markPrice(data.pool)} /> : error ? <Note tone="bad">Can&apos;t load vaults right now. Retrying.</Note> : <VaultListSkeleton rows={4} />}
      </section>
    </div>
  );
}
