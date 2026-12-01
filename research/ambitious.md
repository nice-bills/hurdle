# Hurdle: the ambitious version

**Task as given:** finish the UI, record the demo, submit by Dec 3.
**Outcome it serves:** win UHI11. That means judges must believe, in a few minutes, that Hurdle is real, works, and is needed.

## 1. Altitude: the goal beyond the goal
- **Now:** "a nice app plus a demo video".
- **Higher:** "judges finish the video sure that active LPs need a hurdle". Work backward from the judging rubric: each criterion gets one on-screen proof.
- **Higher still:** "Hurdle outlives the hackathon":
  - a Uniswap Foundation grant ask
  - a mainnet pilot plan with one real curator
- **Plumbing needed:**
  - the exact judging rubric and sponsor list
  - a reproducible "verify it yourself" path (the Integrate page and scripts)

## 2. Depth: do it like the best
- **The killer stat (new knowledge).** Today we show our own bots beating par. A top team would show the problem exists in the wild.
  - Take real Uniswap v3 ETH/USDC positions on mainnet and run each through the same par math.
  - Report the result: "X% of active LP positions last month did worse than doing nothing."
  - That turns the pitch from "a cool hook" into "evidence of a real problem, plus the fix".
- **Rawest material:** onchain Mint, Burn, Collect and Swap events (archive RPC, the subgraph or Dune), not blog posts.
- **Unreasonable target:** every position over 30 days, not a sample of 10.
- **Outside judge:**
  - a script anyone can rerun that gives the same number
  - a measured `forge coverage` figure instead of an estimate
- **Red team:** attack our own mechanism. Can a curator game par with wash fees? (This is open in the README.) Either fix it or show the attack costs more than it pays.

## 3. Range: bring in other fields
- **Verbs:** "convince skeptical experts in 3 minutes that a new primitive is needed and works".
- **Film editor:** structure the demo as hook, then problem stat, then live proof, then payoff. Script it to the second, and have one live settle happen on camera.
- **Quant researcher:** the backtest above, with confidence intervals.
- **Short seller:** the red-team pass.
- **Product designer:** the UI work already in progress.

## Needs we don't have yet
- the judging rubric and sponsor list (from Atrium)
- mainnet event data: Dune, the subgraph or archive RPC (a free tier may work)
- about 1 day of work, out of the 4 left

## Recommended prompt
"Before the demo: (1) build a reproducible script that pulls every Uniswap v3 ETH/USDC mainnet LP position closed in the last 30 days and scores each against Hurdle's par; publish the share that lost to par, with method and a rerun command; (2) red-team the wash-fee attack and either fix it or quantify its cost; (3) measure real test coverage. Then script a 3-minute demo: problem stat, then a live settle on camera, then a bond payout, then how to verify, each tied to a judging criterion."
