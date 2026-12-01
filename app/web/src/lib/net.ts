"use client";

/**
 * Network health for the whole app: navigator.onLine plus a count of fetches that failed in a row at the network level
 * ("Load failed", "Failed to fetch", a timeout). Any response, even an HTTP error, proves the network is up and resets
 * the count. Aborts by the app itself (React Query cancelling a query) do not count.
 */

import { useSyncExternalStore } from "react";

export type Net = { online: boolean; failStreak: number };
let net: Net = { online: true, failStreak: 0 };
const subs = new Set<() => void>();
const set = (n: Partial<Net>) => {
  const next = { ...net, ...n };
  if (next.online === net.online && next.failStreak === net.failStreak) return;
  net = next;
  subs.forEach((f) => f());
};

let installed = false;
/** Wraps window.fetch once to watch for network failures. Safe to call many times. */
export function installNetWatch() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  set({ online: navigator.onLine });
  addEventListener("online", () => set({ online: true }));
  addEventListener("offline", () => set({ online: false }));
  const orig = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    try {
      const r = await orig(...args);
      set({ failStreak: 0, online: true });
      return r;
    } catch (e) {
      const name = (e as Error)?.name;
      if (name === "TypeError" || name === "TimeoutError") set({ failStreak: net.failStreak + 1 });
      throw e;
    }
  };
}

const SERVER: Net = { online: true, failStreak: 0 };
export const useNet = () =>
  useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    () => net,
    () => SERVER,
  );

/** Offline, or 3+ network failures in a row. */
export const netDown = (n: Net) => !n.online || n.failStreak >= 3;
