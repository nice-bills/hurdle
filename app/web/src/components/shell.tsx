"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import { useWalletRestoring } from "@/lib/wallet-pending";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { motion } from "motion/react";
import { HurdleMark, IconChart, IconHome, IconMenu, IconMoon, IconSun, IconSwap, IconVaults, IconX } from "./icons";
import { useTheme } from "./providers";
import { D, addrUrl } from "@/lib/chain";
import { isActive, useTxEntries } from "@/lib/tx-store";
import { installNetWatch, netDown, useNet } from "@/lib/net";
import { DemoWalletMenu } from "./demo-wallet-bar";

const NAV = [
  { href: "/vaults", label: "Vaults" },
  { href: "/create", label: "Create" },
  { href: "/swap", label: "Swap" },
  { href: "/replay", label: "Replay" },
  { href: "/integrate", label: "Docs" },
];

/** Phone tab bar (the reference's floating pill): the four places a depositor goes. The rest live in the menu. */
const TABS = [
  { href: "/", label: "Home", icon: IconHome },
  { href: "/vaults", label: "Vaults", icon: IconVaults },
  { href: "/swap", label: "Swap", icon: IconSwap },
  { href: "/replay", label: "Replay", icon: IconChart },
];

export function Header() {
  const path = usePathname();
  const { mode, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  const active = (h: string) => path === h || path.startsWith(h + "/");

  return (
    <header className="sticky top-0 z-[var(--z-sticky)] bg-bg/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-[1240px] items-center gap-3 px-4 sm:gap-5 sm:px-6">
        <Link href="/" className="flex shrink-0 items-center gap-2 rounded-md font-semibold tracking-[-0.02em]" aria-label="Hurdle home">
          <HurdleMark size={22} />
          <span className="text-[18px]">Hurdle</span>
        </Link>
        <nav aria-label="Main" className="hidden items-center rounded-full bg-bg-3 p-[3px] md:flex">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className={`relative rounded-full px-3.5 py-1.5 text-[13.5px] transition-colors duration-150 ${
                active(n.href) ? "font-medium text-ink" : "text-ink-2 hover:text-ink"
              }`}
            >
              {active(n.href) && (
                <motion.span layoutId="nav-pill" aria-hidden className="absolute inset-0 rounded-full bg-surface shadow-[0_1px_2px_oklch(0_0_0/0.08)]" transition={{ type: "spring", duration: 0.4, bounce: 0.15 }} />
              )}
              <span className="relative">{n.label}</span>
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <span className="hidden items-center gap-2 text-[13px] text-ink-2 lg:flex">
            <span className="pulse-dot h-[7px] w-[7px] rounded-full bg-bar" />
            Unichain Sepolia
          </span>
          <button
            type="button"
            onClick={toggle}
            className="hidden h-11 w-11 place-items-center rounded-full bg-surface text-ink-2 transition-colors hover:text-ink md:grid"
            aria-label={mode === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            {mode === "dark" ? <IconSun /> : <IconMoon />}
          </button>
          <DemoWalletMenu />
          <HeaderConnect />
          <button
            type="button"
            className="grid h-11 w-11 place-items-center rounded-full bg-surface text-ink md:hidden"
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? "Close menu" : "Open menu"}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <IconX /> : <IconMenu />}
          </button>
        </div>
      </div>
      <NetBanner />
      {open && (
        <nav id="mobile-nav" aria-label="Main" className="fade-in mx-4 mb-3 rounded-[22px] bg-surface p-2 md:hidden">
          {NAV.map((n) => (
            <Link
              key={n.href}
              href={n.href}
              aria-current={active(n.href) ? "page" : undefined}
              className={`flex items-center justify-between rounded-2xl px-4 py-3 text-[16px] ${active(n.href) ? "bg-bg-2 font-medium" : "text-ink-2"}`}
            >
              {n.label}
            </Link>
          ))}
          <button type="button" onClick={toggle} className="flex w-full items-center justify-between rounded-2xl px-4 py-3 text-[16px] text-ink-2">
            {mode === "dark" ? "Light theme" : "Dark theme"} {mode === "dark" ? <IconSun /> : <IconMoon />}
          </button>
        </nav>
      )}
    </header>
  );
}

export function TabBar() {
  const path = usePathname();
  const on = (h: string) => (h === "/" ? path === "/" : path === h || path.startsWith(h + "/"));
  return (
    <nav aria-label="Sections" className="fixed inset-x-4 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-[var(--z-sticky)] flex justify-around rounded-full bg-surface p-1.5 shadow-[0_12px_32px_-12px_oklch(0.2_0.01_270/0.35)] md:hidden">
      {TABS.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={on(href) ? "page" : undefined}
          className={`relative grid min-w-[64px] justify-items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] transition-[color,transform] duration-150 active:scale-95 ${on(href) ? "text-ink" : "text-ink-3"}`}
        >
          {on(href) && (
            <motion.span layoutId="tab-pill" aria-hidden className="absolute inset-0 rounded-full bg-bg-2" transition={{ type: "spring", duration: 0.4, bounce: 0.15 }} />
          )}
          <Icon size={21} className="relative" />
          <span className="relative">{label}</span>
        </Link>
      ))}
    </nav>
  );
}

/** Offline, or 3+ network failures in a row: one slim line under the header until a request gets through again. */
function NetBanner() {
  useEffect(() => installNetWatch(), []);
  const net = useNet();
  if (!netDown(net)) return null;
  return (
    <div role="status" className="fade-in mx-auto flex max-w-[1240px] items-center gap-2 px-4 pb-2 sm:px-6">
      <span className="flex w-full items-center gap-2 rounded-full bg-bad-soft px-3.5 py-2 text-[13px] font-medium text-bad">
        <span className="ping-soft h-2 w-2 shrink-0 rounded-full bg-bad" aria-hidden />
        {net.online ? "Network is slow or offline. Retrying…" : "You're offline. Data and transactions resume when you reconnect."}
      </span>
    </div>
  );
}

/**
 * A transaction started on another page: a pill above the tab bar (bottom right on desktop) that leads back to it.
 * Shows while it runs, and once more for its result until the user has seen the card.
 */
export function TxPill() {
  const path = usePathname();
  const all = useTxEntries().filter((e) => e.path !== path && (isActive(e.state) || !e.seen));
  if (!all.length) return null;
  const live = all.filter((e) => isActive(e.state));
  const e = live[0] ?? all[0];
  const label = e.state.label ?? "Transaction";
  const text = live.length
    ? `${live.length} transaction${live.length > 1 ? "s" : ""} in progress · ${label}`
    : e.state.phase === "confirmed" ? `${label} confirmed · view` : `${label} failed · view`;
  const tone = live.length ? "bg-ink text-surface" : e.state.phase === "confirmed" ? "bg-good text-surface" : "bg-bad text-surface";
  return (
    <Link
      href={e.path}
      className={`tx-card-in fixed bottom-[calc(5.4rem+env(safe-area-inset-bottom))] left-1/2 z-[var(--z-sticky)] flex h-10 max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2 rounded-full px-4 text-[13px] font-medium shadow-[0_12px_32px_-12px_oklch(0.2_0.01_270/0.45)] transition-transform duration-150 active:scale-[0.97] md:bottom-6 md:left-auto md:right-6 md:translate-x-0 ${tone}`}
    >
      {live.length ? <span className="h-3.5 w-3.5 shrink-0 animate-spin rounded-full border-2 border-surface/30 border-t-surface" aria-hidden /> : null}
      <span className="truncate">{text}</span>
    </Link>
  );
}

export function Footer() {
  return (
    <footer className="mt-20 pb-[calc(7rem+env(safe-area-inset-bottom))] md:pb-0">
      <div className="mx-auto flex max-w-[1240px] flex-col gap-4 px-4 py-8 text-[13px] text-ink-2 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div className="flex items-center gap-2">
          <HurdleMark size={16} />
          <span>Testnet, not audited.</span>
        </div>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <a className="hover:text-ink" href={addrUrl(D.hook)} target="_blank" rel="noreferrer">Hook on Uniscan</a>
          <a className="hover:text-ink" href="https://github.com/nice-bills/hurdle" target="_blank" rel="noreferrer">Source</a>
          <Link className="hover:text-ink" href="/integrate">Docs</Link>
        </div>
      </div>
    </footer>
  );
}

function HeaderConnect() {
  const restoring = useWalletRestoring();
  if (restoring) return <span aria-busy="true" aria-label="Reconnecting wallet" className="inline-flex h-11 min-w-24 animate-pulse items-center rounded-full bg-surface" />;
  return <ConnectButton chainStatus="icon" accountStatus={{ smallScreen: "avatar", largeScreen: "address" }} showBalance={false} label="Connect" />;
}
