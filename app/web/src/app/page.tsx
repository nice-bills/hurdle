import Link from "next/link";
import { HeroRace } from "@/components/hero-race";
import { HeroChart } from "@/components/hero-chart";
import { HomeScreens } from "@/components/home-screens";
import { IconArrow } from "@/components/icons";

export default function Home() {
  return (
    <div className="pb-8">
      <HeroRace />
      <div className="mt-10" />

      <HomeScreens />

      <section className="card mt-10 p-4 sm:p-6" aria-labelledby="week">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="week" className="text-[22px] font-semibold tracking-[-0.03em]">A real week, replayed</h2>
          <span className="text-[13px] text-ink-2">Mainnet ETH/USDC swaps through the hook</span>
        </div>
        <HeroChart />
      </section>

      <section className="mt-10 grid gap-5 rounded-[28px] bg-ink p-6 text-bg sm:p-10 lg:grid-cols-[1fr_auto] lg:items-center">
        <div>
          <h2 className="text-[clamp(1.5rem,2.6vw,2rem)] font-medium tracking-[-0.03em]">Run the whole loop on testnet.</h2>
          <p className="mt-2 max-w-[60ch] text-[15px] opacity-70">
            Mint mock USDC and WETH, deposit in an open window, move the price with a swap, then settle and watch the bond
            pay or the carry accrue. Or start your own vault and post a bond.
          </p>
        </div>
        <div className="flex flex-wrap gap-2.5">
          <Link href="/vaults" className="inline-flex h-11 items-center gap-2 rounded-full bg-bg px-5 font-medium text-ink">
            Open a vault <IconArrow size={16} />
          </Link>
          <Link href="/create" className="inline-flex h-11 items-center rounded-full px-4 font-medium ring-1 ring-current/25">
            Become a curator
          </Link>
          <Link href="/integrate" className="inline-flex h-11 items-center rounded-full px-3 font-medium opacity-70 hover:opacity-100">
            Developer docs
          </Link>
        </div>
      </section>
    </div>
  );
}
