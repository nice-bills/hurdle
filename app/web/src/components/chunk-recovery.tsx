"use client";

import { useEffect } from "react";

/**
 * After a deploy the old JS chunks are gone, so a tab (or an iPhone page restored from the back-forward cache)
 * that still runs the old build fails with ChunkLoadError / "Failed to fetch RSC payload". One hard reload loads the
 * new build. It loads the page the user was going to when that is known (the RSC error names it, or a link was just
 * tapped), so a failed navigation never drops its target (e.g. /create?vault=…). Guarded against a reload loop.
 */
export const CHUNK_FAILURE = /ChunkLoadError|Loading chunk [\w-]+ failed|Loading CSS chunk|Failed to fetch dynamically imported module|Failed to fetch RSC payload|error loading dynamically imported module/i;
const KEY = "hurdle-chunk-reload";

/** Where the user was going: a failed client navigation should land there, not reload the page they were leaving. */
let intent: { url: string; at: number } | null = null;
const RSC_URL = /RSC payload for (\S+?)\.?(?:\s|$)/;
function targetFrom(msg: string): string | null {
  const m = msg.match(RSC_URL);
  const url = m?.[1] ?? (intent && Date.now() - intent.at < 10_000 ? intent.url : null);
  if (!url) return null;
  try {
    const u = new URL(url, location.href);
    return u.origin === location.origin ? u.pathname + u.search + u.hash : null;
  } catch {
    return null;
  }
}

export function reloadOnceForChunkFailure(msg = ""): boolean {
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return false; // storage blocked: cannot guard against a loop, so do not reload
  }
  const target = targetFrom(msg);
  console.warn(`[hurdle] reloading after a chunk failure: ${msg.slice(0, 160)}`); // shows in ?debug=1 logs
  if (target && target !== location.pathname + location.search + location.hash) location.assign(target);
  else location.reload();
  return true;
}

export function ChunkRecovery() {
  useEffect(() => {
    const onError = (e: ErrorEvent) => {
      const t = e.target as { tagName?: string; src?: string; href?: string } | null;
      const failedAsset = t && (t.tagName === "SCRIPT" || t.tagName === "LINK") && /\/_next\/static\//.test(t.src || t.href || "");
      const msg = `${e.error?.name ?? ""} ${e.message ?? ""} ${e.error?.message ?? ""}`;
      if (failedAsset || CHUNK_FAILURE.test(msg)) reloadOnceForChunkFailure(msg);
    };
    const onReject = (e: PromiseRejectionEvent) => {
      const r = e.reason as { name?: string; message?: string } | string | undefined;
      const msg = typeof r === "string" ? r : `${r?.name ?? ""} ${r?.message ?? ""}`;
      if (CHUNK_FAILURE.test(msg)) reloadOnceForChunkFailure(msg);
    };
    // remember the target of in-app link taps (router.push from code passes its URL in the RSC error message instead)
    const onClick = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (a && a.origin === location.origin && !a.target) intent = { url: a.href, at: Date.now() };
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("error", onError, true); // capture: resource load errors do not bubble
    window.addEventListener("unhandledrejection", onReject);
    return () => {
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onReject);
    };
  }, []);
  return null;
}
