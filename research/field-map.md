# UHI11 field map (snapshot: 2026-12-01)

Scope: every public UHI11 hookathon repo we could find through GitHub search (queries on `uhi11`, `hookathon`, `curated liquidity`, `curator vault`, created after 2026-10-10), plus YouTube, Atrium Academy pages and the Uniswap Foundation blog. **36 public repos found, 34 real entries** (Gauntlet and Oorka are one author's two repos for the same idea and are counted as one; one more repo is empty). About 20 target the curator theme and 6 are close to Hurdle.

This is a lower bound. UHI8 had 134 submissions (https://blog.atrium.academy/alumni-newsletter-edition-5), so many UHI11 entries are not public yet. Demo Day is Dec 11, so the Atrium demo-day video (https://www.youtube.com/watch?v=hFjGluh88Sg) is still a scheduled stream with no content. No UHI11 entry shows up on Devfolio or Taikai, in X search or on the Uniswap Foundation blog. Only one hookathon video is on YouTube (LostWax). Two more are linked from READMEs (Proving Ground, NightShift).

Method note: README text, commit counts (GitHub API `Link` header) and test counts come from the repos themselves. I read each README, not the code. "Overlap" is judged against Hurdle's claim: a curator guarantees at least par (passive full-range LP computed by the hook), pays any shortfall from a bond, keeps 20% above par, and is fired when the bond runs out.

## Rubric and alumni track

**Official UHI11 rubric: not found publicly.** Atrium does not publish one on atrium.academy/uniswap, atrium.academy/sponsors or blog.atrium.academy. What we have:

- Weights quoted by two rival teams in their READMEs (secondary source, unverified):
  - Gauntlet README, section "Mapped to the judging criteria": Original idea 30%, Unique execution 25%, Impact 20%, Functionality 15%, Presentation 10%. https://github.com/debojyoti10CC/gauntlet
  - Ukiyo README, "Judging criteria map": the same five weights, plus a Security row. https://github.com/Abhist17/ukiyo
  - LostWax README, "Judging map": the same five names without weights. https://github.com/ada-nwali/LostWax
- Our own `research/judging-rubric.md` (from UHI10 BiShield feedback): five categories scored 0 to 5, with the judge reading code at function level and rewarding tests that prove claims.
- Theme text (official): "UHI11 (October - December 2026): Curated Liquidity. Focus: Active Management & Curation... Curated LP networks where depositors follow professional managers... Performance fee systems, strategy backtesting infrastructure, and seamless migration between hook-based strategies. Reputation-weighted curation where top performers gain increased AUM". https://blog.atrium.academy/uniswap-hook-incubator-2025-wrapped
- Prizes (official): "each of the four 2026 Hookathons will offer... specific prize pools focused on the best idea meeting the theme criteria." Same blog URL. Dates: hookathon Nov 16 to Dec 3, demo day Dec 11. https://atrium.academy/sponsors

**Alumni track rules: not found.** The only public text is on https://atrium.academy/uniswap under "Alumni Perks": "Graduates who submit a capstone hook can join future hackathons." Nothing public describes a separate alumni prize pool or alumni-only rules. Our `research/competitor-lostwax.md` already says to confirm in the UHI Discord or by email. That is still the only route.

## Summary table

Overlap: **high** means the same core mechanism (benchmark plus bond pays depositors). **partial** means it shares a piece. **none** means no mechanism overlap. Commits and tests are from the README or API; "?" means not checked. Hurdle for comparison: 197 tests, 94.6% line coverage, live app, 24/7 keeper (README).

| # | Name | Repo | Live / video | Overlap | Tests / commits | Deployed |
|---|---|---|---|---|---|---|
| 1 | Oath | https://github.com/Jash-Bohare/Oath | https://oath-bjm.pages.dev/ | **high** | 302 + 21 fork / 108 | Unichain Sepolia, verified |
| 2 | Surety | https://github.com/dotslashshreya/surety | none, video "to do" | **high** | 157 / 21 | not yet (M7 open) |
| 3 | Zenith | https://github.com/Dydex/zenith | https://zenith-hook.vercel.app | **high** | 122 / 104 | Unichain Sepolia, verified |
| 4 | Cadra | https://github.com/bashir1738/cadra | https://cadra.devbash.xyz/ | **high** | 47 / 40 | Unichain Sepolia |
| 5 | Ukiyo | https://github.com/Abhist17/ukiyo | https://ukiyo-ochre.vercel.app | partial-high | 136 / 167 | Unichain Sepolia |
| 6 | Hurdl | https://github.com/DeborahOlaboye/hurdl | https://hurdl-pink.vercel.app | partial-high | 78 / 20 | Unichain Sepolia |
| 7 | LostWax | https://github.com/ada-nwali/LostWax | https://youtu.be/j4m95RlpJK8, https://lost-wax-two.vercel.app | partial | 31 / 27 | Unichain Sepolia |
| 8 | HIGHWATER | https://github.com/Chidubemkingsley/HIGHWATER | none | partial | 99 / 10 | Unichain Sepolia |
| 9 | Pact (PactLiquidity) | https://github.com/Anuoluwapo25/pact-keeper | https://web-gamma-ruddy-74.vercel.app | partial | 114 / 192 | Sepolia |
| 10 | Leash | https://github.com/minrawsjar/Leash | https://leash.website | partial | 101 / 110 | Unichain Sepolia, verified |
| 11 | Gauntlet / Oorka | https://github.com/debojyoti10CC/gauntlet , https://github.com/debojyoti10CC/oorka | dashboard (per README) | partial | 31 and 61+5 / 11 and 87 | Reactive-settled |
| 12 | Podium | https://github.com/VedanshShuklaa/Podium | https://vedanshshuklaa.github.io/Podium/ | partial | 129 / 30 | Unichain Sepolia |
| 13 | Darwin | https://github.com/Manuel-dev01/darwin | https://darwin-hook.vercel.app | partial | ? / 42 | Unichain Sepolia, verified |
| 14 | NoRegret | https://github.com/avishrakshe/NoRegret | https://noregret-lovat.vercel.app | partial | 101 / 17 | Unichain Sepolia |
| 15 | Skyline | https://github.com/Marvy247/Skyline | https://skyline-beta-nine.vercel.app | partial | 80 / 47 | Base Sepolia |
| 16 | Proving Ground | https://github.com/big14way/proving-ground | https://youtu.be/t4v4Hac0RCU , https://provinghq.vercel.app | partial | ? / 21 | ? |
| 17 | Tenure | https://github.com/Cephei18/tenure | https://tenure-hazel.vercel.app | partial-low | ? / 87 | Unichain Sepolia |
| 18 | Covenant | https://github.com/kaustubh76/Covenant | https://covenant-uhi11.vercel.app | low | 181 / 68 | Base Sepolia |
| 19 | Alucard | https://github.com/Ronnieraj37/alucard | https://www.alucard.finance | low | 161 / 52 | yes |
| 20 | CuratorVault | https://github.com/KaushalGoud/curator-vault | none | low | ? / ? | no |
| 21 | VaultCurator | https://github.com/syed-ghufran-hassan/vault-curator | none | low | ? / ? (last push Oct 12) | no |
| 22 | Porkfolio | https://github.com/Maheshsiddu29/porkfolio | none | low | ? / ? (last push Nov 16) | no |
| 23 | Headwind | https://github.com/Jeyvers/headwind | none | low | ? / ? | no |
| 24 | Rangefy | https://github.com/girly-coder01/Rangefy | https://rangefy.vercel.app | none | ? / ? | ? |
| 25 | NightShift | https://github.com/mie-intel/nightshift-uhi | https://nightshift-uhi.vercel.app , video on Google Drive | none | ? / 35 | ? |
| 26 | Flick | https://github.com/pheobeayo/flick | none | none | ? / ? | Base Sepolia |
| 27 | Counterbook | https://github.com/kunal-drall/counterbook | https://counterbook-one.vercel.app | none | 130 / ? | not deployed |
| 28 | Bellows | https://github.com/xqcxx/bellows | none | none | ? / ? | ? |
| 29 | LowTide | https://github.com/jmakwana0x1/LowTide | none | none | ? / ? | "in development" |
| 30 | Hold or Break | https://github.com/ayush18pop/hold-or-break | none | none | ? / ? | ? |
| 31 | 0xCallout | https://github.com/HGJustice/v4Hookathon--0xCallout | none | none | ? / ? | ? |
| 32 | IRL lottery | https://github.com/math-crypt/irl-uhi11 | https://irlprotocol.xyz/hookaton/ | none | ? / ? | Robinhood Chain testnet |
| 33 | NoUSD | https://github.com/maxsiz/uhi11-nousd | none | none | ? / ? | ? |
| 34 | points hook | https://github.com/reymom/uhi11-points-hook | none | none | ? / ? | no |
| - | emarc99/uhi11-hack | https://github.com/emarc99/uhi11-hack | empty repo | none | - | - |

## Per-entry notes: the six that matter most

### 1. Oath (high, the most dangerous)
- **What:** "Curators only earn a performance fee when they beat a passive LP, and their own bond pays depositors when they don't." Source: https://github.com/Jash-Bohare/Oath
- **Mechanism:** each epoch the hook compares the vault with a hypothetical full-range position built from two fee-growth reads. Beat by more than a 35 bps band: curator earns 20% of the excess. Trail by more than the band: bond pays the shortfall beyond the band to depositors, up to the bond. Hook low bits `0x2AA0` (beforeInitialize, beforeAddLiquidity, beforeRemoveLiquidity, beforeSwap, beforeDonate), decoded by us from the address in the README.
- **Overlap:** high. It is the same product (par benchmark, 20% above, bond pays shortfall).
- **Execution:** 302 local tests, 21 mainnet-fork tests, 8 invariants, 98.69% line coverage, 108 commits, deployed and verified on Unichain Sepolia, live results page, and a replay of 19,727 real mainnet swaps. Benchmark "exact to the wei" against a real position on a mainnet fork.
- **Strongest point:** measured benchmark accuracy (F1 to F4 in the README) and a published error budget. It already writes "Paying a curator relative to a passive LP, with a bond for underperformance, is a natural idea for this theme", so it pre-empts the novelty claim.
- **Weak spot:** by its own README, protection is capped at the bond and nothing in the README fires the curator when the bond runs out (it only emits `BondExhausted`). Epochs are daily in the backtest. A 35 bps dead band means small shortfalls are not paid. Vault size is capped at about 1% of pool TVL (the benchmark may hold at most 0.25% of the pool's active liquidity). Roadmap lists "Multiple competing curators" as not done.

### 2. Surety (high)
- **What:** "The first LP manager who pays you back when they lose." Source: https://github.com/dotslashshreya/surety
- **Mechanism:** hook owns the pool liquidity. Several curators each run a slice and post a bond. Every epoch each slice is scored against a full-range LP of the same value, using onchain fee growth and a TWAP mark. The README's fuzz-test list says every slash is exactly min(shortfall, bond). 10% of capital always sits in a full-range anchor that is the benchmark. A drawdown breaker freezes (never slashes) a slice that falls more than 5% below its benchmark and parks it. Flags: not checked.
- **Overlap:** high. Same benchmark, same full-shortfall slash, plus a freeze that resembles our parking.
- **Execution:** 157 tests, 98% line and branch coverage, 11 invariants, Slither notes, bots and a React dashboard, 21 commits. Its status table leaves "M7 Testnet deploy, curator scripts, frontend, video" open, so at snapshot time it shows no live deployment and no video.
- **Strongest point:** closest design to Hurdle, with the best written attack table (thin-pool inflation guard) and the same "slash equals shortfall" promise.
- **Weak spot:** nothing live yet. It could ship a deploy and video in two days, so watch it. Multi-curator slices add complexity.

### 3. Zenith (high)
- **What:** "Curators are paid for beating a passive twin in the same pool, and pay depositors when they fall behind it." Source: https://github.com/Dydex/zenith
- **Mechanism:** each curator opens a sleeve and posts a bond (at least 5% of the sleeve). A passive "twin" control runs beside it. Every 7 days: new high gives the curator 20% of the gain; a new low takes 20% of the drop from the bond, released to depositors over a week. A circuit breaker moves a sleeve to full range and locks the curator out once it is 5% below its best ratio against the twin. Hook uses `beforeSwap` (block-open price). Reactive Network cron keeper on Lasna.
- **Overlap:** high. Passive benchmark, 20% carry, bond, and a lock-out plus parking to passive. Closest to our "fired" line.
- **Execution:** 122 tests (6 invariants, 13 attack tests, 34 planted bugs all caught), external-audit regressions, a 57-vault mainnet study, live frontend, verified hook, 104 commits.
- **Strongest point:** evidence package and the breaker, which targets the drift between epochs.
- **Weak spot:** weekly settlement; the bond pays only 20% of the drop, so depositors are not made whole; the breaker "can trip on bad luck" (its own README says it cut a good vault in the mainnet replay).

### 4. Cadra (high)
- **What:** follow a curator; fees only when the vault beats "the Pace", a full-range benchmark. Source: https://github.com/bashir1738/cadra
- **Mechanism:** curator posts a USDC bond; "If an epoch ends behind the Pace, the bond reimburses followers for the shortfall." Capacity equals bond times a multiplier (2x to 20x) that moves with record. Reactive Network parks the vault into full range when price leaves the mandate band.
- **Overlap:** high on the idea, lower on proof.
- **Execution:** 47 tests, 40 commits, deployed on Unichain Sepolia. Its own README says the Reactive callback loop has not been observed end to end (`lastEnforceResult(1) = false`).
- **Strongest point:** capacity tied to bond, and a clean follower framing.
- **Weak spot:** the automation it is built around is unproven live, and no firing.

### 5. Ukiyo (partial-high)
- **What:** ranks curators by net-of-arbitrage "Edge" (LVR-based) instead of fee APR. Source: https://github.com/Abhist17/ukiyo
- **Mechanism:** "An LVR bond pays depositors when an epoch loses more than the curator's budget, and a curator whose bond is used up is locked out until it posts it back. While a curator is locked out, anyone can trip safe mode: the vault moves to a passive full-range position." Performance fee only above a high-water mark.
- **Overlap:** partial-high. It matches our bond-runs-out then parked-passive flow, but its yardstick is LVR budget, not a passive-LP par, and the lock-out is reversible.
- **Execution:** 136 tests with 10,000 fuzz runs, 167 commits, Unichain Sepolia deployment, a year-long BTC backtest.
- **Strongest point:** the cleanest research claim (fee APR ranks the wrong curator first) and the largest commit history.
- **Weak spot:** the benchmark is a model-derived LVR number, not what a depositor would have had in a passive LP; harder for a judge to read as a guarantee.

### 6. Hurdl, not Hurdle (partial-high, name risk)
- **What:** "pays the curator only for beating HODL." Source: https://github.com/DeborahOlaboye/hurdl
- **Mechanism:** a HODL basket versus the vault; the fee is a share of the excess above a high-water mark; five guardrails (G1 to G5) on rebalances; Reactive sentinel. 78 tests, 20 commits, Unichain Sepolia.
- **Overlap:** partial-high. Same carry-over-benchmark shape, but HODL, not par, and no bond: its README says "A manager bond held as first loss is designed but not built."
- **Name:** "Hurdl" and "Hurdle" are one letter apart and both pitch a hurdle for curators. A judge reading both lists will notice. Lead with "par" and "bond" to separate.
- **Weak spot:** no downside protection built.

## Per-entry notes: the rest

- **LostWax** (partial): paper-trade a strategy for 30 minutes against a "lazy LP", then cast it into a real vault; the fee is on the excess above a high-water mark. Hook uses afterInitialize and afterSwap. Solo, 31 tests, 27 commits, live app and video. Strongest: a clear story and a full demo. Weak: no bond, no protection after cast. Full detail in `research/competitor-lostwax.md`. Sources: https://github.com/ada-nwali/LostWax , https://youtu.be/j4m95RlpJK8
- **HIGHWATER** (partial): epoch settlement against a HODL snapshot; ex-post fee only on beating it. 99 tests, 10 commits, Unichain Sepolia. No bond found in the README. https://github.com/Chidubemkingsley/HIGHWATER
- **Pact (PactLiquidity)** (partial): immutable mandate per vault; each curator posts a bond; anyone can slash a curator who leaves the position out of range, bounty to the reporter, the rest to LPs. Harberger seats: the seat is for sale at the holder's price and is "foreclosed" when the bond runs out. Flags: beforeAddLiquidity, beforeRemoveLiquidity, beforeSwap, afterSwap. 114 tests, 192 commits. It slashes for neglect, not for underperforming a benchmark, but "seat lost when the bond runs out" overlaps our firing line. https://github.com/Anuoluwapo25/pact-keeper
- **Leash** (partial): treasury hires a market maker under a mandate; the hook checks rules every swap, a breach slashes the bond to the treasury. Live and verified on Unichain Sepolia, 101 tests, 110 commits. It is rule-compliance for token treasuries, not LP depositors, and the slashed money goes to the treasury, not depositors. https://github.com/minrawsjar/Leash
- **Gauntlet / Oorka** (partial): challengers post a bond and a dust "probe" position records what their range would have earned; beat the seat holder for N epochs and you take the vault, the old holder's bond is slashed to depositors. This is replacement by competition, not a guarantee against a passive LP. https://github.com/debojyoti10CC/gauntlet , https://github.com/debojyoti10CC/oorka
- **Podium** (partial): curators run slices against a passive range; capital moves to better ones; slash at a -10% record; demotion. Solo, 129 tests, replay of 47,255 swaps, created Nov 30. Video "to be added". https://github.com/VedanshShuklaa/Podium
- **Darwin** (partial): tournament of curators scored against Chainlink; capital follows a no-regret allocator; new curators paper-trade first; stake required. Hook flags `0x38C0`. https://github.com/Manuel-dev01/darwin
- **NoRegret** (partial): same tournament idea, Hedge allocator, scored against holding at an oracle price; bond optional. 101 tests. https://github.com/avishrakshe/NoRegret
- **Skyline** (partial): the curator's capital sits junior to depositor withdrawals, enforced in the hook. Base Sepolia. A first-loss idea, not a par guarantee. https://github.com/Marvy247/Skyline
- **Proving Ground** (partial): capital-free shadow position scored from real swap flow, small bond; same family as LostWax. https://github.com/big14way/proving-ground
- **Tenure** (partial-low): "earned autonomy": losses drain a risk budget and the curator goes FULL, RESTRICTED, FROZEN. Freezes rather than pays. https://github.com/Cephei18/tenure
- **Covenant, Alucard, CuratorVault, VaultCurator, Porkfolio, Headwind** (low): mandate and guardrail vaults, reputation, announced range changes. None pays depositors for underperformance. Porkfolio has "bonded reservations" for a shared vault, not a performance bond.
- **No overlap:** Rangefy (AI volatility fees), NightShift (tokenized-stock oracle via Reactive), Flick (FX price repricing), Counterbook (Hyperliquid book), Bellows, LowTide, Hold or Break (betting), 0xCallout (prediction market), IRL lottery, NoUSD, points hook.

## Lines no rival owns

The honest finding first: **the mechanism line "beat par or pay the difference from a bond" is already claimed.** Oath, Surety, Zenith and Cadra each ship a version of it, and Oath already calls it "a natural idea for this theme". Do not pitch it as new. The lines below are the narrower ones that survived a check against every README listed above. Each is "not found in the README", not proof of absence.

1. **Hourly settlement for as long as a depositor stays.** Oath settles daily in its backtest (https://github.com/Jash-Bohare/Oath), Zenith every 7 days (https://github.com/Dydex/zenith). Other epoch-based rivals do not state a finer cadence in the READMEs we read. Hurdle's README reports 166 hourly settlements on real swaps. Claim: "the guarantee is re-checked every hour, not every week."
2. **No dead band: any shortfall below par is paid** (if the code matches the README wording "pays any shortfall"). Oath ignores shortfalls under 35 bps. Zenith pays only 20% of a drop. Surety pays min(shortfall, bond), so it matches us here. Say "depositors are paid the whole shortfall up to the bond", not "only we pay it".
3. **Fired onchain when the bond runs out, as a permanent end state.** Closest rivals: Ukiyo locks the curator out "until it posts it back" and parks the vault passive; Zenith locks out on a 5% drawdown, not on bond exhaustion; Pact forecloses a seat. So the claim must be the exact combination: bond exhausted by missing par, curator fired, vault parked passive, depositors keep par from then on. Oath only emits `BondExhausted`.
4. **A live testnet firing.** Our README reports a v7 Reckless vault that missed par, paid its whole bond, was fired and parked by the Render keeper. No rival README we read shows a live slash plus ejection on a public testnet. Cadra's README admits its live enforcement loop was not observed. Oath's results are replays, not live.
5. **The number: 66% of 2,151 v3 ETH/USDC positions lost to par.** Rivals cite other studies (Hurdl: 34% beat holding via Bitquery; Zenith: 57 managed vaults; Oath: Loesch et al. and a mainnet fork). Ours is a position-level count against exactly the benchmark the hook enforces. Frame it as "the hurdle exists in the data", not as the only study.
6. **Operational proof:** a 24/7 keeper and a public app that lets a visitor deposit, swap and withdraw (README). Several rivals (Oath, Zenith, Ukiyo, Leash, Darwin) also have live apps, so this is a floor, not an edge.

Lines we should not claim:
- "Most tests." Oath has 302 plus 21 fork tests; Surety 157; Covenant 181; Alucard 161. We have 197.
- "First to use a passive benchmark." LostWax, Oath, Surety, Zenith, Cadra and HIGHWATER (HODL) all do.
- "Only one with a bond." About ten entries have one.
- "Benchmark exactness." Oath states "exact to the wei" and measures it; our README claims 0.001 bp.

Where we are exposed (positioning notes, no code advice):
- Oath beats us on evidence depth and a results site; Surety copies our promise and could add a deploy and a video before Dec 3 (the hookathon ends Dec 3 per https://atrium.academy/sponsors).
- Name collision with Hurdl: keep "par", "bond" and "fired" first in the hero and video.
- Hurdle's own README admits curator economics are harsh (about -93% of the bond in a -14% week). Oath's mainnet-week table shows the same effect, so judges will see both; say it first.
