"use client";

/**
 * Curator-set vault names. The curator signs "Hurdle vault name\n<vault>\n<name>" (personal_sign) and the worker stores it
 * after checking curator() onchain (app/worker/src/names.ts). A saved name shows at once here (local override) while
 * the server's cached overview catches up.
 */

import { useQueryClient } from "@tanstack/react-query";
import { useState, useSyncExternalStore } from "react";
import { signMessage } from "wagmi/actions";
import { wagmiConfig } from "@/components/providers";

export const NAME_MAX = 32;
export const WORKER = process.env.NEXT_PUBLIC_WORKER_URL || "https://hurdle-worker.onrender.com";
export const nameMessage = (vault: string, name: string) => `Hurdle vault name\n${vault.toLowerCase()}\n${name}`;
export const cleanName = (s: string) => s.replace(/\s+/g, " ").trim();

const overrides = new Map<string, string | null>();
const subs = new Set<() => void>();
let ver = 0;
export const nameOverride = (vault: string) => overrides.get(vault.toLowerCase());
export const useNameOverrides = () =>
  useSyncExternalStore((f) => { subs.add(f); return () => void subs.delete(f); }, () => ver, () => 0);

/** A name typed in the create wizard before the vault existed; offered again once it does. */
const PENDING = "hurdle-pending-name";
export const setPendingName = (n: string) => { try { if (n) localStorage.setItem(PENDING, n); else localStorage.removeItem(PENDING); } catch {} };
export const pendingName = () => { try { return localStorage.getItem(PENDING) ?? ""; } catch { return ""; } };

export type SaveState = { s: "idle" | "signing" | "saving" | "saved" | "failed"; msg?: string };

export function useSaveVaultName() {
  const qc = useQueryClient();
  const [st, setSt] = useState<SaveState>({ s: "idle" });
  const save = async (vault: string, raw: string) => {
    const name = cleanName(raw);
    if ([...name].length > NAME_MAX) return setSt({ s: "failed", msg: `At most ${NAME_MAX} characters.` });
    try {
      setSt({ s: "signing" });
      const signature = await signMessage(wagmiConfig, { message: nameMessage(vault, name) });
      setSt({ s: "saving" });
      const r = await fetch(`${WORKER}/name`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ vault: vault.toLowerCase(), name, signature }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error((j as { error?: string }).error || `HTTP ${r.status}`);
      overrides.set(vault.toLowerCase(), name || null);
      ver++;
      subs.forEach((f) => f());
      setPendingName("");
      setSt({ s: "saved" });
      void qc.invalidateQueries();
    } catch (e) {
      const m = (e as Error).message ?? "";
      setSt({ s: "failed", msg: /reject|denied|cancel/i.test(m) ? "Signature cancelled." : /fetch|network|load failed/i.test(m) ? "Couldn't reach the server. Try again." : m.slice(0, 120) });
    }
  };
  return { save, st };
}
