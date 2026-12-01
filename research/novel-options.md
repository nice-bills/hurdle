# Making Hurdle novel again (Dec 1, deadline Dec 3)

**Problem:** "beat a passive LP or the bond pays" is now shared by 4–6 entries (Oath, Surety, Zenith, Cadra…). Allocators that move capital to the best curator also exist (Darwin, NoRegret, Gauntlet). Originality is 30% of the score.

**What only we own:**
- `ParHistory.sol`: par as a public onchain oracle. No rival has one.
- A closed-form par that wash trades can't move.
- A live keeper, indexer and app.
- A real firing on chain.

Build on those.

## Option A: Underwriter market ("back a curator")
Today only the curator can post the bond, so a skilled curator without capital can't run a vault. Instead, **anyone can stake behind a curator's bond.** Backers:
- earn a share of the curator's carry;
- take the shortfall first, pro rata, when the curator misses par;
- are refunded only after a firing.

**Why it's new:**
- The bond turns into a *market price on curator skill*. Top curators attract backing, which means a bigger bond, which means more capacity and AUM.
- That is the theme text almost word for word: "Reputation-weighted curation where top performers gain increased AUM".
- None of the 34 public entries has third-party underwriting. Cadra ties capacity to the curator's own bond, and Oath/Zenith/Surety use curator-only bonds.

**Build:** a `BackedCurator` contract that *is* the vault's curator address. It holds the pooled bond and forwards the operator's range calls. Backers deposit and withdraw outside an open epoch. Carry and slashes are split by stake.
- **No vault redeploy:** your vault and the live vaults keep working, and new vaults can choose it.
- **App:** a "Back this curator" panel on the vault page, showing the backer APR from the on-chain carry history.
- **Size:** about 1 day including tests and the app. Risk: medium.

## Option B: Par protection for *any* LP
Turn Hurdle from "a vault" into **an LP insurance primitive**. Any LP position in a hooked pool can buy a "par floor" from underwriters for a premium. At expiry, `ParHistory` settles it: if the position is worth less than par, underwriters pay the gap.
- **Why it's new:** a total-return swap on LP performance against an onchain benchmark. Nobody in the field does it, and only we have the oracle to settle it.
- **Size:** about 2 days with pricing, settlement and the app. Risk: high for this deadline. Position valuation and premium pricing are both open questions.

## Option C: Concentration-neutral carry (fixes the judges' biggest knock)
Charge carry only on return above a *leverage-matched* par, i.e. par scaled by the vault's liquidity per dollar relative to full range. A narrow range then earns no carry from leverage alone, while depositors still get paid against plain par.
- **Why it's new:** Zenith fixes concentration by scoring per unit of liquidity. We'd fix it while keeping the per-dollar guarantee depositors actually care about.
- **Size:** a contract change plus a redeploy of the vault code (v8), about 8 h. Your current vault stays on v7.

## Recommendation
**A now, C if time allows, B as the roadmap slide.**
- A is the most novel, hits the theme text directly and needs no redeploy.
- C answers the judges' main criticism.
- B is the "where this goes" story: Hurdle becomes the insurance layer for all LPs, with ParHistory as the settlement oracle.

**New one-liner:** "Hurdle puts a price on curator skill: depositors get a par floor, backers underwrite curators they believe in, and capital flows to whoever beats par."
