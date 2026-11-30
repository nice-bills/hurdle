"use client";

import { useEffect } from "react";

/**
 * After a deploy the old JS chunks are gone, so a tab (or an iPhone page restored from the back-forward cache)
 * that still runs the old build fails with ChunkLoadError / "Failed to fetch RSC payload". One hard reload loads the
 * new build. Guarded so a real outage can never cause a reload loop.
 */
export const CHUNK_FAILURE = /ChunkLoadError|Loading chunk [\w-]+ failed|Loading CSS chunk|Failed to fetch dynamically imported module|Failed to fetch RSC payload|error loading dynamically imported module/i;
const KEY = "hurdle-chunk-reload";

export function reloadOnceForChunkFailure(): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return false; // storage blocked: cannot guard against a loop, so do not reload
  }
  location.reload();
  return true;
}

export function ChunkRecovery() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      const t = e.target as { tagName?: string; src?: string; href?: string } | null;
      const failedAsset = t && (t.tagName === "SCRIPT" || t.tagName === "LINK") && /\/_next\/static\//.test(t.src || t.href || "");
      if (failedAsset || CHUNK_FAILURE.test(`${e.error?.name ?? ""} ${e.message ?? ""}`)) reloadOnceForChunkFailure();
    };
    const onReject = (e: PromiseRejectionEvent) => {
      const r = e.reason as { name?: string; message?: string } | string | undefined;
      const msg = typeof r === "string" ? r : `${r?.name ?? ""} ${r?.message ?? ""}`;
      if (CHUNK_FAILURE.test(msg)) reloadOnceForChunkFailure();
    };
    window.addEventListener("error", onError, true); // capture: resource load errors do not bubble
    window.addEventListener("unhandledrejection", onReject);
    return () => {
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onReject);
    };
  }, []);
  return null;
}
