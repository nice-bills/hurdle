# Ambitious: not just "differ from LostWax"

**Task as asked:** change our copy so Hurdle doesn't look like a LostWax copy.
**Outcome it serves:** win UHI11 (theme track, and alumni track since the user finished UHI10) by Dec 3. Judges should remember Hurdle as *the one that pays you when the curator fails*.

## 1. Altitude: beat the whole field, not one rival

LostWax is only the competitor we happened to find.
- **Field map:** find every UHI11 submission we can (YouTube "UHI11", GitHub "UHI11 hookathon", Atrium posts, Discord). For each, record what it does, how it overlaps with us and its weak spot. Then position Hurdle so no other entry can claim the same line.
- **Next step up:** the judges' decision. Score every rival and us on their 4 criteria (Original, Execution, Impact, Functionality) and fix our lowest score first.
- **After the hackathon:** a grant or Uniswap Foundation follow-up. The repo, deck and video should read like "ready to audit and ship", not "hackathon toy".

## 2. Depth: prove the competitor's core idea wrong, with data

A top competitor wouldn't just *say* "trials don't protect depositors". They'd measure it.
- **Backtest:** we already have 2,151 real Uniswap v3 ETH/USDC positions. Simulate LostWax's rule on them: a position that beat par over a short window counts as "cast". Then measure how often a cast position beats par over the *next* week.
  - **If predictive power is weak** (likely), we get a chart nobody else has: "Curators who passed a 30-minute trial still lost to par X% of the time afterwards. A bond is the only thing that paid depositors back."
  - **New knowledge:** how well short-window outperformance predicts later outperformance for LPs.
- **Actuarial check on our own claim:** how often would the bond run out on real history, and what bond size makes "at least par" credible 95% of the time? That answers the judge's first question ("what if the bond runs out?") before they ask it.
- **Outside judge:** a blind panel of 3 judges, each a different model or person, scores Hurdle vs LostWax vs other entries on the official rubric without knowing which one is ours. We fix whatever they score lowest. We don't grade ourselves.

## 3. Range: other fields

The task, as verbs: *get busy judges to believe one cause-and-effect claim and remember it, in 3 minutes, next to 30 other demos.*
- **Insurance:** frame Hurdle as an insurance product: the bond is the premium and par is the coverage. Show a coverage ratio, the way insurers do.
- **Comparative advertising:** one side-by-side card, "trial once" vs "guaranteed every hour". Use our own words, never theirs.
- **Red team:** a skeptical judge who has just watched LostWax. Their 5 hardest questions, with our answers prepared ahead in the deck appendix.

## What's missing

- The list of other UHI11 submissions. These are public videos and repos, so we'd need to search.
- The official judging rubric text (Atrium/Discord), plus confirmation of the alumni track rules. The user has to supply both.
- LostWax-style scoring applied to our v3 dataset. Our data and par code already exist, so this is about 3–4 hours.
- Time: 2 days. The backtest and the field map can run in parallel, and the UI copy changes come after.

## Recommended prompt

> Run three things in parallel for Hurdle (UHI11, deadline Dec 3):
> (1) Map every public UHI11 hookathon submission: what it does, overlap with Hurdle, weak spot. Write to research/field-map.md.
> (2) Backtest: on our 2,151 v3 ETH/USDC positions, apply a "pre-deposit trial" filter (beat par over a short window, try 30 min / 1 day / 1 week). Measure how often those positions beat par over the following week, versus our bond paying the shortfall. Make one chart for the deck, and add a bond-sizing table (bond size vs chance the guarantee holds).
> (3) Blind judge panel: 3 independent judges score the top entries plus Hurdle on Original / Execution / Impact / Functionality.
> Then change the app headline, README, deck outline and demo script to lead with the guarantee, the bond and the backtest chart.
