"use client";

/**
 * App-level store for transactions, so a transaction's progress survives route changes.
 * Each useTx call site owns one entry, keyed by its React id (stable for the same spot in the same page) and the page
 * it started on. A run keeps writing here after its page unmounts; coming back shows the card again, and other pages
 * show a pill (TxPill in shell.tsx). A finished entry is dropped once its card has been seen and its page is left.
 */

import { useSyncExternalStore } from "react";
import type { TxState } from "./tx";

export type TxEntry = { key: string; path: string; state: TxState; seen: boolean; at: number };

let map = new Map<string, TxEntry>();
let snap: TxEntry[] = [];
const subs = new Set<() => void>();

function emit() {
  snap = [...map.values()].sort((a, b) => b.at - a.at);
  subs.forEach((f) => f());
}

export const txStore = {
  get: (key: string) => map.get(key),
  list: (): readonly TxEntry[] => snap,
  put(e: TxEntry) {
    map = new Map(map).set(e.key, e);
    emit();
  },
  drop(key: string) {
    if (!map.has(key)) return;
    map = new Map(map);
    map.delete(key);
    emit();
  },
  subscribe(f: () => void) {
    subs.add(f);
    return () => void subs.delete(f);
  },
};

const EMPTY: TxEntry[] = [];
export const useTxEntries = () => useSyncExternalStore(txStore.subscribe, () => snap, () => EMPTY);

export const isActive = (s: TxState) => s.phase === "simulating" || s.phase === "signing" || s.phase === "pending";
export const isFinal = (s: TxState) => s.phase === "confirmed" || s.phase === "failed";
