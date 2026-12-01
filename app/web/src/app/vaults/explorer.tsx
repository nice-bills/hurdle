"use client";

import { useOverview } from "@/lib/hooks";
import { netDown, useNet } from "@/lib/net";
import { fmtUsd } from "@/lib/format";
import { markPrice } from "@/lib/unit";
import { VaultList, VaultListSkeleton } from "@/components/vault-list";
import { Disclosure, Note } from "@/components/ui";

export function VaultsExplorer() {
  const { data, error, isLoading } = useOverview();
  const net = useNet();
  return (
    <div className="pt-8 sm:pt-10">
      <div className="flex items-baseline justify-between gap-4">
        <h1 className="text-[28px] font-medium tracking-[-0.03em]">Vaults</h1>
        {data && <span className="num text-[14px] text-ink-2">{fmtUsd(data.stats.tvlUsd)} deposited</span>}
      </div>

      <div className="mt-5">
        {error ? (
          <Note tone="bad">{netDown(net) || /load failed|failed to fetch|network|timed? ?out/i.test((error as Error).message)
            ? "Can't reach the network. Check your connection; this page retries every 20 s."
            : `Could not load vaults: ${(error as Error).message}. The chain read failed; this page retries every 20 s.`}</Note>
        ) : isLoading || !data ? (
          <VaultListSkeleton rows={4} />
        ) : (
          <VaultList vaults={data.vaults} price={markPrice(data.pool)} />
        )}
      </div>

      {data && data.legacyVaults.length > 0 && (
        <Disclosure label={`Past vaults (${data.legacyVaults.length})`} className="mt-8">
          <VaultList vaults={data.legacyVaults} price={markPrice(data.legacyPool)} bondIsWeth={!data.legacyPool.wethIs0} />
        </Disclosure>
      )}
    </div>
  );
}
