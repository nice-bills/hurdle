# How past UHI winners presented (and what Hurdle copies)

## What they did
- **Hindsight**, UHI10 Uniswap theme winner ([repo](https://github.com/OoJae/hindsight-hook)):
  - **One-line hook at the top:** "the fee is decided *after* your trade."
  - **A short site, one job per page:** what it is / mechanism / evidence / explorer / live tool / ledger.
  - **A "Try it as a judge (2 minutes)" checklist:** wallet, faucet, then 3 clicks.
  - **An explorer that replays 55,822 real swaps in the browser** with sliders: "try to break it".
  - **Publishes its retractions and the axis where it loses.** Honesty is a selling point.
- **Poincaré**, UHI10 winner ([submission](https://github.com/Prakhar-30/POINCARE/blob/main/SUBMISSION.md)):
  - A demo video of 2 to 4 minutes at 720p or better.
  - It reports the study where the simple baseline wins, next to the one where it wins.
- **Truelend**, 1st prize ([video, 5 min](https://www.youtube.com/watch?v=xZ8icsIlENU)):
  - The problem in one breath (oracles get manipulated, which causes liquidation spirals).
  - Then the two contracts, then the walk-through.
- **UHI11 Demo Day:** Dec 11, 2026, 16:00 UTC, live on YouTube ([link](https://www.youtube.com/watch?v=hFjGluh88Sg)). Finalists present live, so the 3-minute video is what gets us there.

## Pattern
1. A one-sentence promise a non-expert gets.
2. The pain, with one real number.
3. The mechanism as a picture, not code.
4. A live product doing it on chain, with a tx link on screen.
5. Evidence, including where it doesn't win.
6. A 2-minute "try it as a judge" path.

## Hurdle version (draft)
- **Promise:** "Hire a curator for your liquidity. If they lose you money, their own bond pays you back."
- **Pain:** most LPs lose to passive holding (cite our 2,151-position number).
- **Picture:**
  - The depositor gets par (what passive would have earned).
  - The bond covers any shortfall.
  - The curator earns only above its own lazy twin.
- **Live:**
  - Create a vault, back it, watch an hourly settle pay the premium.
  - Show a curator getting fired, with the tx links.
- **Evidence:**
  - Depositors are at or above par in every real week.
  - Leverage earns ~0.
  - The wash attack is sized.
  - The v10 replay of who wins.
- **Judge path:** add a "Try it as a judge (2 minutes)" box to the README top.
