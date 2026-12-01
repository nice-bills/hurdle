# UHI11 judging, round 3: judge-a

Method: read each README, the core hook/vault/settlement contracts at function level, and skimmed the tests. Checked that every claim in a README's "claim -> test" table points to a real test. Fetched every live app listed (all returned HTTP 200: hurdle-app.onrender.com, its keeper /healthz, oath-bjm.pages.dev, zenith-hook.vercel.app, lost-wax-two.vercel.app). Cadra and Surety list no hosted app. Foundry is not installed on this machine, so no suite was run. Test counts are from `grep` and are approximate.

Context that drives the originality scores: five of the six entries are the same core idea. A curator posts a bond, the vault is measured against a passive full-range LP computed from the pool's fee growth, the curator gets a performance fee above it and loses bond below it. Originality therefore comes from what each entry adds on top. The hardest technical point is whether the benchmark rewards plain concentration (leverage) instead of skill. That separates the entries most.

## 1. Scores (0-5; weights 30 / 25 / 20 / 15 / 10)

| Rank | Entry | Original (30%) | Execution (25%) | Impact (20%) | Functionality (15%) | Presentation (10%) | **Weighted** |
|---|---|---|---|---|---|---|---|
| 1 | E2 Hurdle | 4.5 | 4.5 | 3.5 | 4.5 | 3.5 | **4.20** |
| 2 | E1 Zenith | 4.0 | 4.0 | 3.5 | 5.0 | 4.5 | **4.10** |
| 3 | E3 Oath | 3.0 | 4.0 | 3.0 | 4.0 | 4.5 | **3.55** |
| 4 | E5 Surety | 3.5 | 4.0 | 3.0 | 3.5 | 3.5 | **3.53** |
| 5 | E4 LostWax | 3.5 | 2.5 | 2.5 | 3.5 | 4.0 | **3.10** |
| 6 | E6 Cadra | 3.0 | 2.0 | 2.5 | 2.0 | 2.5 | **2.45** |

E2 and E1 are close (0.10 apart). E3 and E5 are effectively tied.

## 2. Per entry

**E2 Hurdle**
- Best: the only entry that builds the theme's "reputation-weighted curation" as working code. `BackedCurator` (`src/BackedCurator.sol`) lets anyone back a curator's bond for transferable `hBACK`, and backers take carry and first loss. On top of that, carry is concentration-neutral: carry is paid only above a "lazy twin" of the narrowest range the vault held (`src/HurdleVault.sol:750-762`, range tracked at `:992`). Every row of the README's claim -> test table maps to a real test (`test/ConcentrationCarry.t.sol`, `test/BackedCurator.t.sol`, `test/ParHistory.t.sol`, `test/ProofClaims.t.sol`, `test/FeeCapAttack.t.sol`). `script/mutants.tsv` has 163 planted bugs, as claimed.
- Worst: the downside is not concentration-neutral. Par is the same capital at full range (`HurdleVault.sol:701-712`), and 100% of any shortfall against par is paid from the bond (`_payShortfall`, `:644-679`). So a curator is slashed for the impermanent loss of its own range, not for lack of skill. The README admits a static curator lost about 93% of its bond in a -14% week, and the average curator burns over half of a 5% bond in 7 days. That is a weak case for curators to join, which caps impact. Hourly epochs, deposits that open only 5 minutes per hour, bond shares, deficit recoup and two factory generations (v7/v8) make it the hardest entry to understand.
- Overclaimed: "Par is exact, and a forge test proves it." A default `forge test` replays only the first day of each week. The full 166-settlement replay is opt-in and is skipped otherwise (`test/ParMatchesOffchain.t.sol:28`, `:79`). "138 of 163 caught" could not be re-run here.

**E1 Zenith**
- Best: the most rigorous measure of skill in the field. A real, funded control sleeve sits in the same pool, and the score is per unit of in-range liquidity against the control's index, minus drift (`src/ZenithHook.sol:752-778`). Settlement uses symmetric high-water and low-water marks, so luck nets to zero, and the fee is capped at the bond held through the period (`src/ZenithSettler.sol:204-245`). It has a value-based breaker (`:286-317`), twin positions checked fee-for-fee against a standalone v4 position, an external audit with regression tests, and Reactive Cron automation that is confirmed live on chain.
- Worst: by its own admission, the core fee path can be gamed. While a static range is out of the price, it is scored as if the curator had timed something, and anyone can choose when the checkpoints fall: -1.94 versus +74.94 on the same excursion. The fix is a "rewrite of the scoring core" that does not fit in the hook's last 37 bytes (24,539 B). Depositors recover only 20% of a shortfall (`SHARE_BPS = 2_000`, `ZenithSettler.sol:33`), against 100% in E2, E3 and E5. It allows at most 3 curators per pool.
- Overclaimed: "measured against a benchmark nobody can move" and "a track record that luck alone cannot build". The README's own section on out-of-range scoring contradicts both. Its mutation check plants only 34 bugs.

**E3 Oath**
- Best: the cleanest specification in the field. `MATH.md` and a Python reference model sit behind every formula. The benchmark is matched to a real full-range position to the wei on a mainnet fork. The 35 bps band is set from measured benchmark error (F3) rather than picked by hand. The settlement rule is 30 lines of easy-to-audit code (`src/libraries/SettlementLib.sol:11-33`). It reports 98.7% line coverage and 8 invariants.
- Worst: the benchmark is the same capital at full range (`BenchmarkLib.create`, `:56`), so it measures leverage plus price direction, not skill. Its own backtest shows the tight-range curator paying $498 of bond in the crash week and the wide curator never touched. Vault size is capped at 0.25% of the pool's active liquidity (about $40k on ETH/USDC), which caps impact. It has one curator per vault and no reputation or network layer. The curator also chooses when an epoch starts (`OathVault.sol:309`), which is a free timing option.
- Unbacked: "Mutation-checked. New logic was verified by breaking the line." The repo has no mutation script, list or results.

**E5 Surety**
- Best: the most "curated network" design. Several curators manage slices of one hook-owned pool. Each epoch, a quarter of the worst curator's capital moves to the best (`_pickShift`, `src/SuretyHook.sol:650`). Scoring and slashing run inside the first swap after the epoch ends, with no keeper (`_enforceIfDue`, `:534-635`). The benchmark guard against thin-pool fee inflation is a real piece of thinking. A live freeze and slash on chain can be checked with one `cast logs` command.
- Worst: same per-capital benchmark problem as E3. In the live demo the *careful* wide-range curator was still slashed 3,402 mUSDC by a -15% move, which shows the slash tracks price exposure, not skill. The hook blocks all outside LPs (`_beforeAddLiquidity` reverts, `:266-273`), so it cannot sit in a real pool. Every swap costs about 40k more gas (161,771 vs 121,167, about +33%), and the swapper who closes an epoch pays 587k gas. The milestone table says the demo video is "to come", and there is no hosted app.
- Overclaimed: "The first LP manager who pays you back when they lose." At least four entries in this round alone do the same.

**E4 LostWax**
- Best: the most distinct framing. Curators run free "wax" shadow trials scored in `afterSwap` from real fee growth (`src/LostWaxHook.sol:201-237`), and only winners become "bronze" vaults (`cast`, `:284-305`). The app loads and the pitch is crisp.
- Worst: the trial measures leverage, and the suite proves it. `test_wax_concentratedRangeBeatsLazyLP` (`test/LostWaxHook.t.sol:56`) shows a narrow shadow beating the lazy LP by construction. The trial lasts 30 minutes, and trials are free while each pool has 16 slots (`MAX_TRACKED`, `:38`). Anyone can run many variants and cast the lucky one, or fill the slots to block other curators. The curator posts no bond and has no downside. Valuation is at spot with a 200-tick check against the price at block open (`:821-832`), not a TWAP. The suite has 31 tests.
- Overclaimed: "Proven before funded" and "Depositors get verifiable curation". What the trial proves is that a range was narrow during a calm half hour.

**E6 Cadra**
- Best: published mandates (price band, minimum width, concentration cap) are enforced on rebalance. The capacity multiplier (2x to 20x the bond, up 1 per epoch ahead, down 2 per epoch behind; `src/libraries/SettlementLib.sol`) is a simple, on-theme lever for reputation.
- Worst: correctness bugs. (1) The Pace benchmark is called with zero fee growth (`src/CadraHook.sol:836`), so it is principal only, and vault value excludes uncollected fees (`getVaultValue`, `:814-826`). (2) The shortfall is in token1 (WETH) units, but it is compared and paid against a bond held in USDC raw units with no conversion (`:560-562` into `SettlementLib`, payout routed at `:593-598`), while the deployed bond token is USDC as currency0. (3) Any single queued deposit whose `minSharesOut` is not met reverts the whole `settle` (`:641`), so one follower can block settlement for the vault. It also has an owner-controlled protocol fee and treasury (`:237-252`) and an 887-line dead `archive/CadraHookUpgradeable.sol`.
- Unbacked: the README says "the Pace calculates ... including passive fee accrual", but the code passes `0, 0`. It also claims "Anti-Sandwich Share Locking: shares locked at deposit time", but shares are minted at settlement NAV (`:629-645`). The Reactive round trip has never been observed (the README admits this). The badge says "47/47 passing".

## 3. If I could fund only one

**E2 Hurdle.** It is the only entry that delivers all four theme pillars in code: performance fees, a bonded floor for depositors, backtesting on real swaps, and a working market for backing curators (`hBACK`), which is what reputation-weighted curation means.
Its par floor pays depositors 100% of a shortfall (Zenith pays 20%), and `ParHistory` makes the benchmark a public good other protocols can settle against.
Funding should go to fixing its curator economics (a concentration-neutral downside). Zenith's per-liquidity score is the stronger measurement and is a close second.

## 4. Single change that would most raise each lower-ranked score

- **E1 Zenith (2nd):** ship the range-aware counterfactual, scoring each range against its own fee growth and loss between checkpoints, so out-of-range excursions and the timing of pokes cannot pay a fee. This closes its one admitted hole and makes "nobody can move it" true.
- **E3 Oath (3rd):** replace the per-capital benchmark with a concentration-neutral one (the same range held static, or per-liquidity as in Zenith), so a tight range is not paid or slashed for leverage. Add a mutation script to back the "mutation-checked" claim.
- **E5 Surety (4th):** make the slash concentration-neutral, so a wide, careful curator is not slashed for a market move. Let outside LPs into the pool, or move the vault into a separate contract, so it can run on a real pool.
- **E4 LostWax (5th):** require a bond and a minimum trial long enough to include a trending period, scored against a static copy of the same range. As written, a narrow range passes by construction.
- **E6 Cadra (6th):** fix the bond-unit mismatch in `settle` (convert the token1 shortfall to bond-token units) and put fee growth back into the Pace. Until then the core settlement does not pay the right amount.
