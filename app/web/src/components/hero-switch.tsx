"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { HeroRace } from "./hero-race";
import { HeroPressure } from "./hero-pressure";

/** Preview switch for the two hero directions: /?hero=race or /?hero=field. No param keeps the current hero. */
export function HeroSwitch({ classic }: { classic: ReactNode }) {
  const h = useSearchParams().get("hero");
  if (h === "race") return <HeroRace />;
  if (h === "field") return <HeroPressure />;
  return <>{classic}</>;
}
