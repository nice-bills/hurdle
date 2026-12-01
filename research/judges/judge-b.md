# judge-b: UHI11 Active Management and Curated Liquidity

Method: cloned or downloaded each repo into `/tmp/claude-1000/judges/judge-b/`. E2 (hurdle) was read from the local checkout `/home/bills/code/hurdle` because the GitHub clone stalled. I read each README and the core contract(s) and skimmed the tests. I did not run `forge test` (submodules were not fetched). Test counts come from grepping `function test` / `invariant`, not from a run. Live URLs were fetched only (no wallet): hurdle-app 200, hurdle-worker healthz ok, zenith-hook.vercel.app 200, oath-bjm.pages.dev 200, lost-wax-two.vercel.app 200. Surety and Cadra list no live app.

Disclosure: I am running from the E2 owner's workspace. I scored E2 as I would any entry, and it does not rank first.

## 1. Scores (0-5) and ranking

Weights: Original 30%, Execution 25%, Impact 20%, Functionality 15%, Presentation 10%.

| Rank | Entry | Original | Execution | Impact | Function | Present. | Weighted |
|---|---|---|---|---|---|---|---|
| 1 | E1 Zenith | 4.5 | 4.8 | 4.0 | 4.5 | 4.5 | **4.48** |
| 2 | E3 Oath | 3.8 | 4.7 | 3.6 | 3.8 | 4.2 | **4.03** |
| 3 | E2 Hurdle | 3.6 | 4.0 | 3.8 | 4.5 | 3.8 | **3.90** |
| 4 | E5 Surety | 4.0 | 4.5 | 3.4 | 2.5 | 3.2 | **3.70** |
| 5 | E4 LostWax | 4.0 | 2.8 | 2.8 | 3.8 | 3.8 | **3.41** |
| 6 | E6 Cadra | 3.0 | 2.2 | 2.6 | 2.8 | 3.8 | **2.77** |

## 2. Per entry

### E1 Zenith (https://github.com/Dydex/zenith)
- Best: a passive "control sleeve" twin in the same pool, with per-unit-of-liquidity scoring and symmetric fee/slash capped at the bond (`src/ZenithHook.sol:742-790` `_checkpoint`/`_accrue`/`_drift`; `src/ZenithSettler.sol`). Backed by 13 attack tests (`test/ZenithAttacks.t.sol:53-382`), twin-fee-to-the-wei tests, invariants, a 34-mutant script (`script/mutation.sh`), and a live Reactive Cron loop with a cited tx.
- Worst: the core score is wrong when the price leaves a curator's range. The README admits this (`README.md:175-181`, `:382`): a static curator scores -1.94 or +74.94 depending on who pokes. It is the open problem of the design and gives a fee-without-skill path, bounded by the bond. Also 3 curators per pool, one pool per hook, hook at 24,539 B (37 bytes spare).
- Unbacked or overclaimed: "a track record that luck alone cannot build" (README intro) is contradicted by its own out-of-range finding. The scoring-rule table (`README.md` "Zenith's rule" vs per-capital) comes from a model that keeps liquidity in range, which the audit showed is not the real case. The author says so. I could not run the 122 tests or mutation script.

### E3 Oath (https://github.com/Jash-Bohare/Oath, site https://oath-bjm.pages.dev/)
- Best: capital-free benchmark (two fee-growth reads plus closed form: `src/libraries/BenchmarkLib.sol`, `src/libraries/SettlementLib.sol`), with the error budget measured, not asserted. Fork tests F1-F4 (`test/fork/F1_Identity.t.sol`, `F3_Replay.t.sol`) bound the error (3.38 / 33.96 / 116 bps by vault size) and derive the 35 bps band and the 0.25% size cap from it. 8 invariants, ~330 test functions, 98.7% line coverage claimed.
- Worst: the cap makes it small by design (`src/OathVault.sol:329` `VaultTooLarge`; about $40k on the demo pool). It is one curator per vault, and the vault unwinds its whole position at every settle (README epoch lifecycle). The results page is a read-only chart of replays, and there is no interactive dApp. The only on-chain deployment is the hook, factory and deployer.
- Unbacked or overclaimed: "Exact to the wei" is shown for the benchmark vs a real full-range position (F1/F2), but under fixed-size flow the README itself shows 34 bps and 116 bps error, so "exact" holds only for arbitrage-driven flow. "Mutation-checked" is stated with no script in the repo. The backtest results are generated from a mainnet fork, not live.

### E2 Hurdle (https://github.com/nice-bills/hurdle, app https://hurdle-app.onrender.com)
- Best: it is the most complete product. There is a live dApp, an indexer, a 24/7 keeper (`hurdle-worker.onrender.com/healthz` returned ok, 17 vaults indexed, 3-block lag), native-ETH vaults, ERC20 shares, a factory with a pinned vault code hash, and `src/ParHistory.sol`, a reusable public oracle for the passive-LP return (`test_matchesVaultParOverAnEpoch`). 190 test functions, 24 invariants claimed, an audit trail, and honest curator-economics tables (`research/curator-economics.md`).
- Worst: par is not exact. It is fee-capped at `maxFeeAprBps` (`src/HurdleVault.sol:62-69`, `:196`), a tuned heuristic calibrated on one fee tier. `HurdleVault.sol` is 1,072 lines. It is one curator per vault with hourly deposit windows (5 min). The "never below par" results come from replay and synthetic flow. v3 depositors really ended 0.77% below par (README admits it).
- Unbacked or overclaimed: the headline "66% of active LP capital lost to passive" is a v3 ETH/USDC study over three windows, and it is evidence for the problem, not for Hurdle. "No oracle" is true, but the vault depends on a TWAP the hook builds, and a pool must be new with that hook (README "Why a hooked, fresh pool"). "Depositors guaranteed par" is bounded by the bond, which the README says.

### E5 Surety (https://github.com/dotslashshreya/surety)
- Best: the most developed multi-curator design. Hook-owned liquidity is split into curator slices. A benchmark guard caps what a swap adds to a thin-pool benchmark (`src/SuretyHook.sol:499-640`, `SuretyMath`), a drawdown breaker freezes but never slashes, and a permanent full-range anchor keeps the pool honest. 157 test functions, 11 invariants over 7,680 actions, a table of attacks tied to test names (`test/SuretyAttacks.t.sol`), and "attacks we found and closed".
- Worst: it is not deployed and has no live app. README status table: "M7 Testnet deploy, curator scripts, frontend, video: —" (`README.md:25`). Everything runs on a local anvil chain. A judge cannot touch it. Slashes are paid to depositors only up to the bond, with no cross-epoch deficit.
- Unbacked or overclaimed: the README leads with "the first LP manager who pays you back when they lose", yet its own limitations say a thin-pool attacker can still gain about 0.9 per unit of fees spent. The dashboard "calls the deployed SuretyMath library", but there is no deployment, only a local chain. I did not verify the 98%/98%/100% coverage figures.

### E4 LostWax (https://github.com/ada-nwali/LostWax)
- Best: the most original framing. "Wax" paper-trade trials with zero capital, scored in `afterSwap` against a lazy LP, then "cast" into a live vault only if ahead (`contracts/src/LostWaxHook.sol:189-310`). The alpha fee uses a high-water mark and is skipped while the price is off its block-start (`:485-520`). Deployed, with a live Vercel app, a keeper workflow, and 31 tests.
- Worst: there is no bond and no slashing, so depositors carry all downside. The only protection is that the trial was positive. Trials last 30 min on testnet (`trialDuration` immutable). A concentrated shadow in a quiet range beats a full-range LP almost by construction (`test_wax_concentratedRangeBeatsLazyLP`). Valuation is at spot with a 200-tick guard. Sybil trials cost only gas.
- Unbacked or overclaimed: "Proven before funded" and "Only winners go live" overstate what one short fee-accrual window shows. The wax shadow earns global fee growth with no dilution of the pool, and this is not modelled. README itself lists "Valuation uses spot price" and shares not ERC-20. "Judging map" claims verifiable curation, but nothing in the code prevents a lucky trial from being cast.

### E6 Cadra (https://github.com/bashir1738/cadra)
- Best: the cross-chain Reactive wiring is real and is honestly reported. The README separates "Confirmed" from "Not yet confirmed". A `BandLeft` event is on-chain, and delivery to `CadraReactive.react()` and the `enforce()` return callback are "not yet observed" (`README.md:45`, `:84`). Mandate bands and capacity multiplier tied to track record are a sensible curator-reputation idea.
- Worst: the benchmark leaves out fees. `getPaceValue` calls `PaceLib.computePaceValue(v.paceLiquidity, twapSqrtPrice, 0, 0)` (`contracts/src/CadraHook.sol:836`), with a comment that pool fee growth is "not a reliable measure". So the "Pace" is principal-only, not "a full-range position including fees". Vault NAV (`getVaultValue`, `:814`) also counts only idle plus range principal. The comparison is mostly impermanent loss and not LP skill. Epoch 1 settles neutrally (`:555`). There is an owner, a treasury and a protocol fee (`setProtocolFeeBps`, `:246`).
- Unbacked or overclaimed: "The Pace calculates exactly what followers' capital would have earned in a plain full-range position... including passive fee accrual" (`README.md` Solution and Section 5 formula) is false in code. The `Pace Benchmark Math` in README section 5 includes fee-growth deltas, but the contract passes zero. Test counts are inconsistent: "47/47", "39 tests" and "36+10+..." test functions. The safety loop is described in the present tense as autonomous but is unverified end to end.

## 3. If I could fund only one

E1 Zenith. It is the only entry whose economics (a same-pool passive twin, a symmetric slash and fee capped at the bond, and a value breaker) are backed by adversarial tests, a mutation script, a mainnet study, and a live automation loop, and whose largest flaw is disclosed. The benchmark is hard to game, and the open scoring bug is bounded by the bond. Oath is the runner-up on rigor, but it is capped at roughly 1% of TVL.

## 4. Single change that most raises each non-first entry

- E3 Oath (2nd): ship a live interactive dApp with a funded testnet vault and a real curator. The benchmark and tests are already top-tier, but nothing can be touched, and a size cap so tight needs a path to larger vaults (the "ways to go bigger" are all unbuilt).
- E2 Hurdle (3rd): replace the APR fee cap in `HurdleVault.sol:62-196` with an exact, uncapped benchmark (or prove the cap never binds on more than two weeks of replay), and cut the vault down toward a smaller, more auditable core. "Par" is its whole claim, and the heuristic weakens it versus Oath's measured-exact benchmark.
- E5 Surety (4th): deploy to Unichain Sepolia with a hosted dashboard and the keeper bot running (finish M7). The design and tests would rank at the top for exactness if anyone could use it.
- E4 LostWax (5th): add a curator bond with slashing and make the cast gate statistical (minimum swap count or volume, TWAP valuation) instead of "ahead after 30 minutes". Without it, "proven before funded" has no meaning and depositors have no recourse.
- E6 Cadra (6th): pass the pool's fee growth into `getPaceValue` and count the vault's collected and uncollected fees in `getVaultValue`. Today the central claim (beat a fee-inclusive passive benchmark) is not what the code measures. After that, complete the end-to-end Reactive proof.
