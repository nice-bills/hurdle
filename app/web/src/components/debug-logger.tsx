"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { wagmiConfig } from "@/components/providers";

/**
 * Remote debug logger. Does nothing unless debug mode is on: open any page with ?debug=1 (remembered in sessionStorage and
 * localStorage so it survives wallet app round-trips); ?debug=0 turns it off. While on, events are batched to the worker (POST /log)
 * every 2 s and read back by app/worker/scripts/logs.ts. Never logs private keys: strings are scrubbed of 0x + 64 hex, the demo
 * wallet's localStorage key is never read, and tx hashes are shortened.
 */
const WORKER = process.env.NEXT_PUBLIC_WORKER_URL || "https://hurdle-worker.onrender.com";
const FLAG = "hurdle-debug";
const SID = "hurdle-debug-sid";

type Ev = { ts: number; kind: string; data: Record<string, unknown> };

function store(s: "session" | "local") {
  try { return s === "session" ? window.sessionStorage : window.localStorage; } catch { return null; }
}

/** Reads ?debug=, persists it, returns whether debug is on. Safe when storage is blocked. */
export function debugEnabled(): boolean {
  try {
    const q = new URL(window.location.href).searchParams.get("debug");
    if (q === "1") { store("session")?.setItem(FLAG, "1"); store("local")?.setItem(FLAG, "1"); }
    else if (q === "0") { store("session")?.removeItem(FLAG); store("local")?.removeItem(FLAG); return false; }
    return store("session")?.getItem(FLAG) === "1" || store("local")?.getItem(FLAG) === "1";
  } catch { return false; }
}

const HEX64 = /0x[0-9a-fA-F]{64}/g;
// SDK relay identifiers (channelId, pubkey) are session secrets: keep 8 characters only.
const RELAY_ID = /(channel(?:Id)?|pubkey|publicKey|symKey)(["'=:\s]+)([0-9a-zA-Z-]{8})[0-9a-zA-Z-]{4,}/gi;
const scrub = (s: string) => s.replace(HEX64, "0x[redacted]").replace(RELAY_ID, "$1$2$3…");
const shortHex = (h: string) => (h.length > 20 ? `${h.slice(0, 10)}…${h.slice(-6)}` : h);
const shortAddr = (a?: string | null) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : null);

function fmt(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return scrub(v).slice(0, 600);
  if (typeof v === "bigint") return v.toString();
  if (v instanceof Error) return scrub(`${v.name}: ${v.message}`).slice(0, 600);
  if (v === null || typeof v !== "object") return v;
  if (depth > 2) return "[obj]";
  if (Array.isArray(v)) return v.slice(0, 10).map((x) => fmt(x, depth + 1));
  const o: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 12)) o[k] = /key|secret|mnemonic|seed/i.test(k) ? "[redacted]" : fmt(x, depth + 1);
  return o;
}
const line = (args: unknown[]) => args.map((a) => (typeof a === "string" ? scrub(a) : JSON.stringify(fmt(a)) ?? String(a))).join(" ").slice(0, 900);

let started = false;
let session = "";
let buf: Ev[] = [];

const SESSION_CAP = 20_000; // events per session (the worker also caps 20k/day per session)
let sent = 0;

function emit(kind: string, data: Record<string, unknown> = {}) {
  if (sent++ >= SESSION_CAP) return;
  buf.push({ ts: Date.now(), kind, data });
  if (buf.length > 1000) buf = buf.slice(-500);
}

function flush(unload = false) {
  if (!buf.length) return;
  const events = buf.splice(0, 200);
  // text/plain keeps this a "simple" cross-origin request: no CORS preflight, which unload paths cannot wait for
  const body = JSON.stringify({ session, events: JSON.parse(scrub(JSON.stringify(events))) });
  try {
    if (unload && navigator.sendBeacon?.(`${WORKER}/log`, new Blob([body], { type: "text/plain" }))) return;
    void fetch(`${WORKER}/log`, { method: "POST", body, headers: { "content-type": "text/plain" }, keepalive: body.length < 60_000 }).catch(() => {});
  } catch { /* logging must never throw */ }
  if (buf.length) setTimeout(() => flush(unload), 50);
}

const patched = new WeakSet<object>();
const TX_METHODS = new Set(["eth_sendTransaction", "eth_sendRawTransaction", "wallet_switchEthereumChain", "wallet_addEthereumChain", "eth_requestAccounts", "eth_chainId", "personal_sign", "eth_signTypedData_v4"]);
const EVENTS = ["chainChanged", "accountsChanged", "connect", "disconnect"];

/** Wrap request() and listen for the four EIP-1193 events on one provider. Never alters arguments or results. */
function hookProvider(p: unknown, label: string) {
  const prov = p as { request?: (a: { method: string; params?: unknown }) => Promise<unknown>; on?: (e: string, f: (x: unknown) => void) => void } | null;
  if (!prov || typeof prov !== "object" || patched.has(prov)) return;
  patched.add(prov);
  try {
    prov.on?.call(prov, "connect", () => {});
    for (const ev of EVENTS) {
      prov.on?.call(prov, ev, (x: unknown) => emit("eip1193", { provider: label, event: ev, value: Array.isArray(x) ? x.map((a) => shortAddr(String(a))) : fmt(x) }));
    }
    const orig = prov.request;
    if (typeof orig === "function") {
      prov.request = function (this: unknown, args: { method: string; params?: unknown }) {
        const m = args?.method;
        const tracked = TX_METHODS.has(m);
        if (tracked) {
          const p0 = (Array.isArray(args.params) ? args.params[0] : null) as { to?: string; value?: string; from?: string } | null;
          emit("tx", { phase: "submitted", method: m, provider: label, to: shortAddr(p0?.to), value: p0?.value, params: m.startsWith("wallet_") ? fmt(args.params) : undefined });
        }
        const r = orig.call(this, args);
        if (tracked) {
          Promise.resolve(r).then(
            (res) => emit("tx", { phase: "result", method: m, ok: true, hash: typeof res === "string" && res.length === 66 ? shortHex(res) : undefined, result: typeof res === "string" && res.length < 66 ? res : undefined }),
            (e: { code?: number; message?: string }) => emit("tx", { phase: "result", method: m, ok: false, code: e?.code, error: fmt(e?.message ?? e) }),
          );
        }
        return r;
      } as typeof orig;
    }
  } catch (e) { emit("logger", { msg: `hook failed: ${fmt(e)}` }); }
}

function start(): void {
  if (started) return;
  started = true;
  const s = store("session");
  session = s?.getItem(SID) || Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 6);
  try { s?.setItem(SID, session); } catch { /* fine */ }

  emit("session", { ua: navigator.userAgent, url: location.pathname + location.search.replace(/[?&]debug=\d/, ""), w: innerWidth, h: innerHeight, standalone: (navigator as unknown as { standalone?: boolean }).standalone ?? false });

  for (const lvl of ["error", "warn", "info", "log"] as const) {
    const orig = console[lvl].bind(console);
    console[lvl] = (...args: unknown[]) => { try { emit("console." + lvl, { msg: line(args) }); } catch { /* ignore */ } orig(...args); };
  }
  addEventListener("error", (e) => emit("error", { msg: scrub(String(e.message)), src: `${(e.filename || "").split("/").pop()}:${e.lineno}:${e.colno}` }));
  addEventListener("unhandledrejection", (e) => emit("rejection", { msg: line([e.reason]) }));
  document.addEventListener("visibilitychange", () => emit("visibility", { state: document.visibilityState }));
  addEventListener("pageshow", (e) => emit("pageshow", { persisted: e.persisted }));
  addEventListener("pagehide", (e) => { emit("pagehide", { persisted: e.persisted }); flush(true); });
  addEventListener("online", () => emit("net", { online: true }));
  addEventListener("offline", () => emit("net", { online: false }));

  // injected provider(s), if any
  const eth = (window as unknown as { ethereum?: { providers?: unknown[] } }).ethereum;
  if (eth) { hookProvider(eth, "window.ethereum"); eth.providers?.forEach((p, i) => hookProvider(p, `window.ethereum[${i}]`)); }

  // wagmi: status, chain, connector, short account; hook each connector's provider when it connects
  let last = "";
  const onState = () => {
    const st = wagmiConfig.state;
    const conn = st.current ? st.connections.get(st.current) : undefined;
    const snap = { status: st.status, chainId: st.chainId, connector: conn?.connector.id ?? null, account: shortAddr(conn?.accounts?.[0]), connChain: conn?.chainId ?? null };
    const j = JSON.stringify(snap);
    if (j !== last) { last = j; emit("wagmi", snap); }
    if (conn) void conn.connector.getProvider().then((p) => hookProvider(p, conn.connector.id)).catch(() => {});
  };
  onState();
  wagmiConfig.subscribe((st) => st, onState);

  // ---- user actions: clicks, scroll, inputs, forms, keys, viewport, network, modals, navigation ----
  const cssPath = (el: Element) => {
    const parts: string[] = [];
    for (let n: Element | null = el; n && n !== document.body && parts.length < 5; n = n.parentElement) {
      let t = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${t}#${n.id}`); break; }
      const c = typeof n.className === "string" ? n.className.trim().split(/\s+/)[0] : "";
      if (c && !c.includes(":") && c.length < 24) t += "." + c;
      parts.unshift(t);
    }
    return parts.join(">");
  };
  const label = (el: Element) => {
    const h = el as HTMLElement;
    const lab = (el as HTMLInputElement).labels?.[0]?.textContent;
    return scrub((h.getAttribute("aria-label") || lab || h.getAttribute("placeholder") || h.innerText || h.textContent || "").replace(/\s+/g, " ").trim().slice(0, 60));
  };
  const describe = (t: EventTarget | null) => {
    const el = (t as Element | null)?.closest?.("a,button,[role=button],[role=tab],[role=menuitem],[role=option],input,select,textarea,summary,label,[data-testid]") ?? (t as Element | null);
    if (!el || !(el as Element).tagName) return {};
    const e = el as HTMLElement;
    return { tag: e.tagName.toLowerCase(), role: e.getAttribute("role") || undefined, text: label(e) || undefined, href: (e as HTMLAnchorElement).getAttribute?.("href")?.split("?")[0] || undefined, testid: e.getAttribute("data-testid") || undefined, path: cssPath(e) };
  };
  addEventListener("click", (e) => emit("click", { ...describe(e.target), x: Math.round(e.clientX), y: Math.round(e.clientY) }), true);

  let lastScroll = 0, scrollTimer: ReturnType<typeof setTimeout> | undefined;
  const scrollEv = () => {
    lastScroll = Date.now();
    let where: string | undefined;
    for (const h of Array.from(document.querySelectorAll("h1,h2,[id]")).slice(0, 400)) { if (h.getBoundingClientRect().top <= innerHeight * 0.4) where = h.id || label(h); else break; }
    emit("scroll", { y: Math.round(scrollY), h: document.documentElement.scrollHeight, at: where });
  };
  addEventListener("scroll", () => {
    if (Date.now() - lastScroll >= 500) scrollEv();
    else { clearTimeout(scrollTimer); scrollTimer = setTimeout(scrollEv, 500); }
  }, { passive: true });

  // value logged only for numeric amount fields; never for text (could hold a key)
  const field = (t: EventTarget | null, withValue: boolean) => {
    const el = t as HTMLInputElement | null;
    if (!el?.tagName || !/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return null;
    const numeric = el.tagName === "INPUT" && (el.type === "number" || el.inputMode === "decimal" || el.inputMode === "numeric") && el.type !== "password";
    return { field: el.id || el.name || label(el) || cssPath(el), type: el.type, ...(withValue && numeric ? { value: scrub(String(el.value).slice(0, 30)) } : {}) };
  };
  addEventListener("focusin", (e) => { const f = field(e.target, false); if (f) emit("focus", f); });
  addEventListener("focusout", (e) => { const f = field(e.target, false); if (f) emit("blur", f); });
  addEventListener("change", (e) => { const f = field(e.target, true); if (f) emit("change", f); }, true);
  addEventListener("submit", (e) => emit("submit", { form: (e.target as HTMLFormElement)?.id || cssPath(e.target as Element) }), true);
  addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === "Escape") emit("key", { key: e.key, ...describe(e.target) }); }, true);

  addEventListener("resize", (() => { let t: ReturnType<typeof setTimeout>; return () => { clearTimeout(t); t = setTimeout(() => emit("resize", { w: innerWidth, h: innerHeight }), 300); }; })());
  addEventListener("orientationchange", () => emit("orientation", { angle: screen.orientation?.angle ?? (window as unknown as { orientation?: number }).orientation }));
  addEventListener("popstate", () => emit("nav", { type: "popstate", url: location.pathname }));
  addEventListener("hashchange", () => emit("nav", { type: "hashchange", hash: location.hash.slice(0, 40) }));

  // network: only failures (status >= 400, thrown) or slow (> 3 s); path only, never bodies; the debug uploads themselves are skipped
  const origFetch = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(WORKER + "/log")) return origFetch(input, init);
    const t0 = performance.now();
    const info = () => { try { const u = new URL(url, location.href); return { host: u.host === location.host ? undefined : u.host, path: u.pathname.slice(0, 80), method: (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase() }; } catch { return { path: "?" }; } };
    try {
      const r = await origFetch(input, init);
      const ms = Math.round(performance.now() - t0);
      if (r.status >= 400 || ms > 3000) emit("net", { ...info(), status: r.status, ms });
      return r;
    } catch (e) {
      emit("net", { ...info(), status: "error", ms: Math.round(performance.now() - t0), err: fmt(e) });
      throw e;
    }
  }) as typeof window.fetch;

  // RainbowKit modal open/close (rendered into a dialog / [data-rk] portal)
  const modalOpen = () => !!document.querySelector('[role="dialog"][aria-modal], [data-rk] [role="dialog"], [data-rk] [aria-modal="true"]');
  let wasOpen = false;
  new MutationObserver(() => {
    const o = modalOpen();
    if (o !== wasOpen) { wasOpen = o; emit("modal", { open: o, title: label(document.querySelector('[role="dialog"]') ?? document.body).slice(0, 40) }); }
  }).observe(document.body, { childList: true, subtree: true });

  setInterval(() => flush(false), 2000);
  flush(false);
}

export function DebugLogger() {
  const path = usePathname();
  const [on, setOn] = useState(false);

  useEffect(() => {
    const e = debugEnabled();
    setOn(e);
    if (e) start();
  }, []);

  useEffect(() => {
    if (started) emit("route", { path, search: location.search.replace(/[?&]debug=\d/, "") });
  }, [path, on]);

  if (!on) return null;
  return (
    <span
      aria-hidden
      title={`debug session ${session}`}
      style={{ position: "fixed", left: 6, bottom: 6, zIndex: 2147483000, width: 8, height: 8, borderRadius: 4, background: "#e5484d", opacity: 0.55, pointerEvents: "none" }}
    />
  );
}
