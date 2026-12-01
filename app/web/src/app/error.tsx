"use client";

import { useEffect } from "react";
import { btn } from "@/components/ui";
import { CHUNK_FAILURE, reloadOnceForChunkFailure } from "@/components/chunk-recovery";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const stale = CHUNK_FAILURE.test(`${error.name} ${error.message}`);
  // a stale build after a deploy: reload once into the new one instead of showing an error
  useEffect(() => { if (stale) reloadOnceForChunkFailure(`${error.name} ${error.message}`); }, [stale, error]);
  return (
    <div className="pt-24 text-center">
      <h1 className="text-[24px] font-semibold">Something broke on our side.</h1>
      <p className="mx-auto mt-2 max-w-[48ch] text-ink-2">{error.message || "Unexpected error."} Chain data is unaffected; reload to try again.</p>
      <button className={btn.primary + " mt-6"} onClick={reset}>Try again</button>
    </div>
  );
}
