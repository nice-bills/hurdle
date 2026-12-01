"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useOverview } from "@/lib/hooks";
import { netDown, useNet } from "@/lib/net";
import { fmtNum, fmtUsd } from "@/lib/format";
import { UnitToggle, markPrice } from "@/lib/unit";
import type { VaultStatus } from "@/lib/types";
import { VaultList, VaultListSkeleton } from "@/components/vault-list";
import { Disclosure, Note, Segmented, btn } from "@/components/ui";

const FILTERS: ("ALL" | VaultStatus)[] = ["ALL", "ACTIVE", "FROZEN", "FIRED"];

export function VaultsExplorer() {
  const { data, error, isLoading } = useOverview();
  const net = useNet();
  const [f, setF] = useState<(typeof FILTERS)[number]>("ALL");
  const list = useMemo(() => (data ? data.vaults.filter((v) => f === "ALL" || v.status === f) : []), [data, f]);
  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: 0, ACTIVE: 0, FROZEN: 0, FIRED: 0 };
    data?.vaults.forEach((v) => { c.ALL++; c[v.status]++; });
    return c;
  }, [data]);

  return (
    <div className="pt-8 sm:pt-10">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[clamp(2rem,4vw,2.6rem)] font-medium leading-tight tracking-[-0.04em]">Vaults</h1>
        </div>
        <Link href="/create" className={btn.ghost}>Create a vault</Link>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-between gap-3">
        <Segmented
          tabs
          label="Filter by status"
          value={f}
          onChange={setF}
          className="max-w-full overflow-x-auto"
          options={FILTERS.map((x) => ({
            v: x,
            label: (
              <>
                {x === "ALL" ? "All" : x[0] + x.slice(1).toLowerCase()} <span className="num text-ink-3">{counts[x]}</span>
              </>
            ),
          }))}
        />
        <div className="flex flex-wrap items-center gap-4 text-[13px] text-ink-2">
          <UnitToggle />
          {data && <span className="num">TVL {fmtUsd(data.stats.tvlUsd)} · ETH ${fmtNum(data.pool.price, 0)}</span>}
        </div>
      </div>

      <div className="mt-4">
        {error ? (
          <Note tone="bad">{netDown(net) || /load failed|failed to fetch|network|timed? ?out/i.test((error as Error).message)
            ? "Can't reach the network. Check your connection; this page retries every 20 s."
            : `Could not load vaults: ${(error as Error).message}. The chain read failed; this page retries every 20 s.`}</Note>
        ) : isLoading || !data ? (
          <VaultListSkeleton rows={3} />
        ) : list.length ? (
          <VaultList vaults={list} price={markPrice(data.pool)} />
        ) : (
          <div className="card px-6 py-12 text-center">
            <p className="font-semibold">No {f.toLowerCase()} vaults.</p>
            <p className="mt-1 text-ink-2">{f === "FIRED" ? "Nobody has been fired yet. That is the point." : "Try another filter, or create one."}</p>
          </div>
        )}
      </div>

      {data && data.legacyVaults.length > 0 && (
        <Disclosure label={`Past vaults (${data.legacyVaults.length})`} className="mt-10">
          <p className="px-1 text-[13px] text-ink-2">The earlier deployment, read-only. Reckless was fired onchain here on 2026-11-22.</p>
          <VaultList vaults={data.legacyVaults} price={markPrice(data.legacyPool)} bondIsWeth={!data.legacyPool.wethIs0} />
        </Disclosure>
      )}
    </div>
  );
}
