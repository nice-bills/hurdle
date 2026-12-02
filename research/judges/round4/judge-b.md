# UHI11 Hookathon, round 4: Judge B

## 0. What I did and did not verify

- Read all six READMEs, then the core scoring and settlement code of each entry. I skimmed the test lists and spot-checked claim -> test names.
- **I did not get a clean `forge test` run on any entry.** Foundry 1.5.1 auto-ran `git submodule` installs in the clones (the libs were missing or stale). I killed it within a minute or two. **Side effect I caused:** `git status` now shows modified `lib/` submodule entries in zenith, hurdle, oath, surety and cadra. No `src/`, `test/` or `script/` file was touched. Treat the clones' `lib/` dirs as dirty. LostWax has no `lib/` at all, so it cannot build as shipped without `make install`.
- Test counts below are README claims plus `function test` counts. I could not reproduce any pass/fail result.
- Live apps: all five URLs returned HTTP 200. They are client-rendered shells, so I did not exercise any wallet flow. Hurdle's keeper `/healthz` showed `ok:true`, indexer lag of 3 blocks, 25 vaults, keeper and curator bots funded, and a swap at 15:56Z.
- Reactive callbacks, mainnet-fork results and all gas and backtest numbers are unverified claims.

## 1. Scores

| Rank | Entry | Orig (30) | Exec (25) | Impact (20) | Func (15) | Pres (10) | **Total** |
|---|---|---|---|---|---|---|---|
| 1 | E1 Zenith | 4.5 | 4.0 | 3.5 | 4.0 | 4.5 | **4.10** |
| 2 | E2 Hurdle | 4.5 | 4.0 | 3.5 | 4.0 | 4.0 | **4.05** |
| 3 | E3 Oath | 3.0 | 4.5 | 3.0 | 3.5 | 4.5 | **3.60** |
| 4 | E5 Surety | 3.5 | 4.0 | 3.0 | 3.5 | 4.0 | **3.58** |
| 5 | E4 LostWax | 3.5 | 2.5 | 2.5 | 4.0 | 3.5 | **3.13** |
| 6 | E6 Cadra | 3.0 | 2.5 | 2.0 | 2.5 | 3.0 | **2.60** |

Zenith and Hurdle are 0.05 apart, which is inside my own error.

## 2. The hard question: leverage and wash trading

| Entry | Does the benchmark reward plain concentration? | Wash trading |
|---|---|---|
| Zenith | No while the price stays in range: it scores per unit of liquidity (`ZenithScoring.t.sol:40,48`). **Open hole, admitted in the README:** once the price leaves a static range, the score depends on who pokes. The audit saw -1.94 versus +74.94 for the same excursion. | Costs the curator (README claims 5.29 tokens poorer). Fee and slash are capped at the bond. |
| Hurdle | No. Carry sits above par and above a "lazy twin" of the vault's narrowest range, credited with pool-wide fee growth, so it is an upper bound (`HurdleVaultV9.sol:776-793`). | Deposits are depth-gated (`_checkDepth`, :739). README admits holes against an attacker who supplies the depth. The bond bounds the damage. |
| Oath | **Yes.** It compares against a full-range position of the same capital with a 35 bps band. The crash-week "tight range" curator earned a fee. | The benchmark shares the fee growth. The 0.25%-of-pool vault cap is partly a measurement guard. |
| Surety | **Yes.** It compares against a full-range position of the same value. | Fee-growth guard (a swap's growth is capped as if the pool were as deep as the vault). Test: `SuretyAttacks.t.sol:119,124,202`. |
| LostWax | **Yes, by design.** `test_wax_concentratedRangeBeatsLazyLP` (`LostWaxHook.t.sol:56`) is the qualifying path. There is no bond and the trial is free. | The shadow earns the pool's fee growth without diluting it. Spot-price valuation; only a 200-tick same-block guard. |
| Cadra | **Worse.** The Pace is `computePaceValue(paceLiquidity, twap, 0, 0)` (`CadraHook.sol:841`), so the benchmark carries no fees. Any vault that collects fees beats it. | The fee exclusion was a deliberate patch for donation inflation. It removes the thing the benchmark is meant to measure. |

## 3. Per entry

### E1 Zenith
- **+** Per-unit-liquidity scoring against a live control sleeve is the cleanest answer I saw to leverage. Mainnet scoring-rule attack table: `evidence/SCORING.md`.
- **+** Rigour: 13 attack tests, an external audit with regression tests (`ZenithAuditFixes.t.sol`), 34 mutation checks, invariants, and a twin-position fee test. The Reactive Cron keeper has a live callback tx in the README.
- **+** Original extras: a value-per-share breaker versus the control, slashes released over a week, and a 57-vault mainnet study.
- **−** The deployed v3 still carries the out-of-range scoring hole (README "A static range the price leaves is not scored at zero"). A curator can collect a fee from this up to its bond.
- **−** The hook has 37 bytes of headroom under 24 KB. Capacity is 3 curators and 4 sleeves, and 7-day periods. The README is about 8,400 words. The thesis is strong but buried.

### E2 Hurdle
- **+** Original beyond the shared core: a bond-paid par floor, a transferable `hBACK` backing market (`BackedCurator`), a public `ParHistory` benchmark oracle, and a lazy-twin carry hurdle.
- **+** Evidence: onchain par matches an offchain script to under 0.001 bp (`ParMatchesOffchain.t.sol`). 163 planted bugs with 138 caught and the other 25 explained. A live firing tx and a live two-backer vault. A keeper that runs unattended (healthz above). Claim table names tests that exist (`ConcentrationCarry.t.sol:61,82,119`, `WashBound.t.sol:186,321`).
- **+** The README is unusually frank. It says the premium cannot cover an average curator's loss (break-even 140-175% a year) and that the wash bound has holes.
- **−** **v9, which carries the best claims (no fee cap, premium, depth gate), appears not to be deployed.** `script/DeployV9.s.sol` exists, but there is no V9 entry under `broadcast/` and no v9 address in the README table (only Factory v7 and v8 plus Backed). The live demo vaults run older code. I could not rule out an undocumented deployment.
- **−** Version sprawl. `src/` and `test/` carry v7, v8 and v9 side by side (about 24k lines in total). That makes review hard and invites drift.
- **−** Deposits open only for 5 minutes after each hourly settle. Mock tokens, testnet, model audits only. No Reactive or other partner integration.

### E3 Oath
- **+** Best test discipline in the set: 302 local tests, 21 mainnet-fork tests, 8 invariants, a `MATH.md` spec and a Python reference model. The "exact to the wei" benchmark claim is supported by named fork tests (`test/fork/`).
- **+** Honest measurement-error table and a stated band (35 bps) derived from it.
- **−** Vaults are capped at about 0.25% of pool liquidity (about $40k on the demo pool). That is a ceiling on real impact.
- **−** No leverage normalisation (§2). It is a clean version of the shared core with little added. One pool per vault via the factory.
- **−** The live site is a results page replayed from scripts, not an interactive product (`oath-bjm.pages.dev`).

### E5 Surety
- **+** Real additions: several curators compete in one pool, capital moves from the worst to the best curator at settlement, and enforcement runs inside the first swap after an epoch (keeperless).
- **+** The breaker freezes and never slashes mid-epoch, and a 10% full-range anchor stops the pool being pushed for free. The thin-pool benchmark-inflation attack is found, fixed and tested (README "Attacks we found and closed").
- **+** Testnet logs show a freeze and slash that can be checked with `cast`. 157 tests, Slither notes in `audit/`.
- **−** No leverage normalisation (§2). The hook is a 1,064-line monolith that owns one pool's liquidity, and a hook-owned vault limits composability.
- **−** The frontend has no public URL I could find. The video is "to come". Three curators maximum, with bot-driven demo activity.

### E4 LostWax
- **+** The "audition before funding" idea (wax trial, then bronze vault) is distinctive and easy to explain. It has a live app, four pools and a keeper workflow.
- **−** There is no curator bond, so a bad curator pays nothing. A free shadow trial that rewards concentration (`LostWaxHook.t.sol:56`) invites sybil auditions and leveraged lucky runs. The shadow earns pool fee growth without diluting it (`LostWaxHook.sol:201-225`).
- **−** Spot-priced valuation; the README concedes that a price held across blocks is not caught. Shares are not ERC-20. 31 tests; I could not build it (no libs).

### E6 Cadra
- **+** The Reactive-triggered mandate parking is a sensible use of the partner. The README is candid that the end-to-end loop is **not yet observed**: "delivery of that event … and the return callback … have not yet been observed".
- **−** The Pace excludes fees, so the benchmark is broken (§2). The owner-controlled protocol fee and treasury setters sit alongside archived upgradeable contracts.
- **−** The headline safety loop is unverified. Pace and vault value use a TWAP and settlement is mostly bookkeeping, but the hard question is not answered. I found no live app URL.

## 4. Fund one

I would fund **Zenith**. It is the only entry whose benchmark neutralises leverage by construction, backed by a mainnet scoring study, an external audit with regression tests and a live Reactive loop. The unfixed out-of-range scoring hole is disclosed, specific and fixable, and it is bounded by the bond cap. Hurdle is a near tie with a more useful product shape, a floor plus a backing market. I would fund Hurdle second.

## 5. Hurdle: three changes to raise its score before Dec 3

1. **Deploy v9 and make it the demo.** The v9 premium, exact par and depth gate are the best claims, and none are visible live. Broadcast `DeployV9`, add the addresses and a settled live epoch to the README table, and point the app at them. Do this first: it turns the best claims into live evidence. Expected effect: Functionality +0.5, Execution +0.25.
2. **Cut the version sprawl and sharpen the README.** Move v7 and v8 to `archive/`, with the tests that only cover them. Put one table at the top: current contracts, tests, live txs. Replace the claim table's "(v8)/(v9)" mixing with v9-only rows. Expected effect: Presentation +0.5, Execution +0.25.
3. **Close or measure the wash-bound hole with a number.** Add a test that sizes the cost to an attacker who supplies the depth (loss versus bond at risk), and show the lazy twin rejecting a narrow static range on a recorded week. Also shorten the 5-minute deposit window, or add a one-click "deposit window open at HH:MM" banner in the demo. Expected effect: Impact +0.25, Execution +0.25.

Presentation tip: lead the demo with "a static narrow range earns zero carry, and a curator that misses par pays from its bond", since that is the answer to the hardest question.
