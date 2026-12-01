# judge-b, UHI11 round 2

Method: read each README, the core contract(s), grepped the tests for the README's claims, counted test functions (`function test|invariant` in `*.t.sol`), fetched live URLs. Did not run forge (read-only brief). Live checks: hurdle-app 200, oath-bjm.pages.dev 200, zenith-hook.vercel.app 200, lost-wax-two.vercel.app 200. Surety and Cadra list no hosted app.
Declared bias: E2 is the repo owner's project. I scored it on the same evidence as the rest and counted its own "Honest limits".

## 1. Scores (0-5) and weighted totals, ranked

Weights: Original 30, Unique execution 25, Impact 20, Functionality 15, Presentation 10.

| Rank | Entry | Original | Execution | Impact | Function | Present | Total |
|---|---|---|---|---|---|---|---|
| 1 | E2 Hurdle | 4.5 | 4.5 | 4.0 | 4.5 | 4.5 | 4.40 |
| 2 | E1 Zenith | 4.5 | 4.5 | 3.5 | 4.0 | 4.5 | 4.23 |
| 3 | E3 Oath | 3.5 | 4.5 | 3.5 | 4.5 | 4.5 | 4.00 |
| 4 | E5 Surety | 3.5 | 4.0 | 3.5 | 4.0 | 3.5 | 3.70 |
| 5 | E4 LostWax | 4.0 | 3.0 | 2.5 | 3.0 | 4.0 | 3.30 |
| 6 | E6 Cadra | 3.0 | 2.5 | 2.5 | 2.5 | 3.0 | 2.70 |

Test function counts: E3 330, E2 243, E5 168, E1 122, E6 88, E4 31.

## 2. Per entry

**E2 Hurdle**
- Best: the only entry with a market for curator reputation (`BackedCurator` + `hBACK`, test/BackedCurator.t.sol:171,439) plus a public par oracle (`ParHistory`). Every README claim-table test exists (e.g. test/ConcentrationCarry.t.sol:61,82,119,180; test/FeeCapAttack.t.sol:160; test/ParHistory.t.sol:42). A real on-chain firing is linked.
- Worst: depositors can only enter in a 5-minute window after each hourly settle (`DEPOSIT_WINDOW = 300`, src/HurdleVault.sol:77), which is poor for real use. Floor is bond-bounded, one pair studied, mock tokens, "model audits only" (its own README says so).
- Unbacked/overclaimed: "the pool computes par ... with no oracle" is mostly true, but the par fee credit is capped at 80% APR (`MAX_FEE_APR_BPS`, HurdleVault.sol:63), so par is not exact under bursts. The README discloses this. "Reputation-weighted" is only bond-weighted; there is no on-chain track-record score.

**E1 Zenith**
- Best: a real passive twin sleeve in the same pool (`deployControl`, ZenithHook.sol:312), scoring from actual holdings at every checkpoint (`_accrue`, :752-779), block-open price clamp, and a 57-vault mainnet study. Attack tests are specific (test/ZenithAttacks.t.sol:53-155).
- Worst: its own audit found the core score is wrong for a static range the price leaves (-1.94 vs +74.94 depending on who pokes). README calls it "the main open problem" and it is unfixed. `_checkpoint` loops over all sleeves (:742-749), capped at `MAX_SLEEVES = 4` (:44), so it is a 4-curator network at most.
- Unbacked/overclaimed: "a track record that luck alone cannot produce" and "a benchmark nobody can move" sit next to the admitted scoring hole. The "34 planted bugs, all caught" claim has a runner (script/mutation.sh) that I did not execute, so I treat it as unverified.

**E3 Oath**
- Best: the benchmark is validated against a real mainnet fork, "to the wei" (test/fork/F1_Identity.t.sol:32, F2, F3, F4), with a real-data replay of 19,727 swaps and a Python reference model. 330 tests, 11 contracts' worth of unit tests per library.
- Worst: the idea is the common bond-vs-passive pattern with one curator per vault, no backing, no reputation, no multi-curator network. A 35 bps dead band is a built-in deductible, so calm weeks never pay or charge anyone (README results: 3 of 4 windows all "inside").
- Unbacked/overclaimed: the fork evidence only runs with `--fork-url` (test/fork/ForkBase.sol:50 skips otherwise), so a reader cannot reproduce "to the wei" from plain `forge test`. F3's own README admits fixed-size flow errs 34 bps at 1% of TVL.

**E5 Surety**
- Best: genuinely networked design: hook owns one pool, up to 3 curators each get a slice, plus a 10% full-range anchor and a freeze-never-slash drawdown breaker. 168 tests, 11 invariants, Slither triage, and a verifiable on-chain slash event.
- Worst: no hosted app and "video to come" in the status table; only 3 curator slots (`MAX_CURATORS = 3`, SuretyHook.sol:113). Losses beyond the bond are uncovered (its Known limitations).
- Unbacked/overclaimed: "There is no keeper" is not quite right: `settle()` needs a caller for reallocation (SuretyHook.sol:499-507, paid a reward). "No benchmark is credited more than its capital share" is a capped bound, and the README later admits up to ~0.9 gain per unit of fees spent by a >50% holder.

**E4 LostWax**
- Best: the most different idea: free "wax" trial scored in `afterSwap` from real fee growth before any deposit is allowed (`sculpt`/`cast`, LostWaxHook.sol:245-307). Clean docs, working live app, demo video and deck.
- Worst: no bond, no slashing, no skin in the game. Trials cost only gas, so a curator can open many and cast the lucky one (selection bias, no sybil cost). A cast needs only `strat > bench` at spot after `trialDuration` (:284-296), 30 minutes on testnet. Alpha fee is high-water-mark only, so losses are never charged to the curator.
- Unbacked/overclaimed: "Proven before funded" and "depositors get verifiable curation" overreach: a 30-minute spot-priced paper trade proves almost nothing, and README admits spot pricing and no TWAP. "The curator can never take depositor funds" is untested for the rebalance swap path beyond a 100-tick cap. Only 31 tests.

**E6 Cadra**
- Best: Reactive Network integration is a real sponsor-track idea (BandLeft -> CadraCallback), with mandates enforced on rebalance and a bond with a capacity multiplier.
- Worst: the benchmark ("Pace") has no fees in it: `getPaceValue` passes `0, 0` fee growth (CadraHook.sol:828-837, comment says LP fee accounting "remains a separate issue"). So any concentrated vault that earns fees beats Pace and pays a perf fee on passive fee income. This defeats the core premise.
- Unbacked/overclaimed: README says Pace is "a plain full-range position ... including passive fee accrual" and that fees are charged "only on the surplus above the Pace", but the code excludes fees. It also says the Reactive loop is "autonomous", yet its own text states delivery of `BandLeft` and the return callback "have not been observed". The 47/47 test badge is stale (88 test functions exist).

## 3. If I could fund only one

E2 Hurdle. It is the only entry that turns "curation" into a market (third-party backing with hBACK) and ships a reusable par oracle, on top of a benchmark that is tested against its README claims and a live app that loads.
Zenith is a close second on originality and has the best empirical write-up, but its own audit left the scoring core unsound.
Oath is the safest engineering, but the idea is the least differentiated of the top three.

## 4. Single change that most raises each runner-up

- E1 Zenith: fix the range-aware score (score each range against its own fee growth, README "main open problem") so a static range the price leaves scores about zero. That removes the only thing between it and first place.
- E3 Oath: add a multi-curator or backer layer (let third parties back a vault's bond) so there is a reputation story. The measurement is already first-class; the idea is not.
- E5 Surety: ship a hosted dashboard and the video, and raise `MAX_CURATORS` beyond 3 (or make it configurable) so the "curated network" is real.
- E4 LostWax: require a bond (or a stake slashed on a failed or abandoned trial) to `sculpt`, and TWAP-price the cast check. That removes free selection bias.
- E6 Cadra: include fee growth in `getPaceValue` (the existing global-fee-growth guard from other entries would do) and show one end-to-end Reactive callback on-chain. Without that the core claim is false.
