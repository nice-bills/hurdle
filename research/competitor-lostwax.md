# Competitor: LostWax (UHI11, solo, Ada Nwali)

- **Links:**
  - Video: https://youtu.be/j4m95RlpJK8 (3:34, uploaded Nov 30)
  - Code: https://github.com/ada-nwali/LostWax
  - App: https://lost-wax-two.vercel.app/
- **Size:** about 2,000 lines of Solidity, 31 tests and 27 commits, written Nov 19–30. The hook uses afterInitialize and afterSwap, and a GitHub Actions keeper trades every 10 minutes.

## What they built

1. **Wax:** a curator writes down a strategy with no money in it. The hook scores this paper position in `afterSwap` from real fee growth and compares it with a "lazy LP" (full range, never moves).
2. **Bronze:** after a 30-minute trial, a strategy that is ahead can be "cast" into a real vault, which anyone can deposit into or withdraw from.
3. **Fee:** the curator earns only on the excess over the lazy LP, minted above a high-water mark.

Tagline: "Proven before funded."

## Where we overlap (the copy risk)

| Idea | LostWax | Hurdle |
|---|---|---|
| Passive full-range benchmark | "lazy LP" | "par" |
| Curator paid only above the benchmark | alpha fee above a high-water mark | 20% carry above par |
| Computed by the pool, no oracle | yes | yes |
| Unichain Sepolia, curator vaults | yes | yes |

A judge skimming both will see the same picture: "beat the passive LP, get paid on the excess". **Do not lead with that.** It's the part we share.

## Where we're different (lead with this)

| | LostWax | Hurdle |
|---|---|---|
| When the curator is tested | once, before any money comes in (30 min, paper) | every hour, for as long as depositors are in |
| What happens when the curator underperforms *with real money* | nothing. Depositors take the loss, and the curator just earns no fee | **the curator pays the shortfall from a posted bond** |
| Curator's money at risk | none ("I'm only paying gas") | a bond, slashed automatically |
| Bad curator | stays on | **fired onchain** once the bond runs out; the vault parks passive |
| Depositor promise | "they looked good in a trial" | **at least par, backed by collateral** |
| Evidence | a 30-minute demo trial | 66% of active v3 capital lost to par (2,151 positions); 166 hourly settlements on real swaps; par matches offchain to 0.001 bp; a live firing on testnet |
| Tests | 31 | 197, 94.6% line coverage, audit PoCs |

**Key point:** a past track record, whether from a paper trial or anything else, predicts little. LostWax filters curators at the door. Hurdle insures depositors in the room.

## Pitch lines (pick one)

- "Others make curators prove it once. Hurdle makes them prove it every hour, with their own money."
- "Not a track record. A guarantee."
- "Your curator beats doing nothing, or pays you the difference."

## What to change on our side so we don't look like a copy

1. **Lead with the bond and the guarantee everywhere** (hero, deck slide 1, video first 15 s). "Beat par" comes second.
2. **Home hero number:** use a guarantee number, such as "Depositors below par: 0 of N settlements" or "$X paid to depositors from bonds", rather than only "81% beat par". "Beat par" is the LostWax pitch.
3. **Show the firing on screen in the demo:** a vault that missed par, the bond paying out and the curator fired. LostWax has nothing like it, so it's our best visual.
4. **Never say "lazy LP", "trial", "cast" or "proven".** Say "par", "bond", "guarantee", "settlement" and "fired".
5. **Lead the deck with the 66% stat.** It is real data. LostWax has none.
6. **One honest line on prior work in the README/deck:** "Unlike pre-deposit trials, Hurdle's check never ends and is collateralised". This shows we know the field, which helps the Original score.

## Their weak spots (only use if asked, don't trash them)

- A 30-minute paper trial is easy to game: pick a calm half-hour, cast, then drift.
- After the cast, depositors bear 100% of the downside.
- The shadow scoring is fee credit while in range. We haven't checked whether they value IL the same way par does.

## Alumni track

The user finished UHI10, so we're likely eligible. Confirm the track rules in the UHI Discord/email and enter both tracks if allowed.
