# UHI11 round 3: judge-b

Method: read each README, the core hook/vault code, and the test lists. I could not run `forge` (not installed here), so test claims are checked by reading the test names and bodies, not by running them. Live apps fetched with curl: hurdle-app (200, `/api/overview` returns live pool JSON), oath-bjm.pages.dev (200, static results page), zenith-hook.vercel.app (200), lost-wax-two.vercel.app (200). Surety and Cadra list no hosted app. No wallets connected.

Repo root for all paths: `/tmp/claude-1000/-home-bills-code/2a054a3f-2e2f-4c37-88f9-4379c5c53741/scratchpad/judge-repos/`

## 1. Scores (0-5) and ranking

Weights: Idea 30%, Execution 25%, Impact 20%, Functionality 15%, Presentation 10%.

| Rank | Entry | Idea | Execution | Impact | Function. | Present. | Weighted |
|---|---|---|---|---|---|---|---|
| 1 | E1 Zenith | 4.5 | 4.5 | 3.5 | 4.5 | 4.5 | **4.30** |
| 2 | E2 Hurdle | 4.0 | 4.5 | 4.0 | 4.5 | 4.0 | **4.20** |
| 3 | E5 Surety | 4.0 | 4.5 | 3.5 | 4.0 | 3.5 | **3.98** |
| 4 | E3 Oath | 3.5 | 4.0 | 3.5 | 4.0 | 4.0 | **3.75** |
| 5 | E4 LostWax | 4.0 | 3.0 | 3.0 | 3.5 | 4.0 | **3.48** |
| 6 | E6 Cadra | 3.0 | 2.0 | 2.5 | 2.5 | 2.5 | **2.53** |

Zenith vs Hurdle is close (0.10). Hurdle is the stronger product surface (live app, keeper, backing market). Zenith is the stronger mechanism design and the more honest self-audit.

## 2. Per entry

**E1 Zenith**
- Best: The in-pool "twin" control sleeve plus a score that is per unit of liquidity vs the control's own result (`src/ZenithHook.sol:752-779`, `_accrue`). It is attacked with 13 named tests (`test/ZenithAttacks.t.sol`), an external-audit regression file (`test/ZenithAuditFixes.t.sol`), and a mutation script with 34 planted bugs (`script/mutation.sh`, 34 `mutate` calls, matches the README).
- Worst: The score can be wrong for a range the price leaves. README admits a static range scores -1.94 or +74.94 depending on who pokes (README.md:187). The fix needs a scoring rewrite that did not fit the contract size limit. It is the core number the whole product pays on.
- Unbacked/overclaimed: The headline "a track record that luck alone cannot produce" is contradicted by the project's own audit finding above. Minor: README says 122 tests; I count about 131 test functions, so this is under-claimed, not over.

**E2 Hurdle**
- Best: The only entry that covers the theme's "reputation-weighted curation" with working code: `BackedCurator` (`src/BackedCurator.sol`, transferable `hBACK`, backers take losses first) plus the public `ParHistory` benchmark. Every README claim-table row maps to a real test name (I grepped all 15; all exist, mostly in `test/ConcentrationCarry.t.sol`, `test/BackedCurator.t.sol`, `test/ParHistory.t.sol`). Carry pays only above both par and the vault's own untouched range (`src/HurdleVault.sol:741-749`, `lazyTwin` at 750). 163 mutants listed in `script/mutants.tsv`; live app serves real pool data.
- Worst: Par is not exact on-chain. It is capped at 80% APR of fees (`src/HurdleVault.sol:63-66`) and README itself says a real hour above the cap counted as curator excess 6 times in 831. The floor only exists while the bond lasts, and `HurdleVault.sol` is a 1,135-line single contract that is hard to audit. One pair, mock tokens, testnet.
- Unbacked/overclaimed: README line 15 says par needs "no oracle", but the vault marks everything at a TWAP from the hook's own price accumulator (`HurdleVault.sol:859`, `945-957`). It is a self-built oracle, not no oracle. The live "firing" and "two backers" claims are on-chain txs I could not verify.

**E5 Surety**
- Best: The only entry where several competing curators share one pool with bonds, capital capped at k times bond, a mid-epoch freeze breaker, and reallocation of capital from the worst to the best curator (`src/SuretyHook.sol:534-666`, `_pickShift`, `_reallocate`). This is curated-LP-network design done in code. Test depth is excellent: 11 invariants, fuzz, attack and boundary suites (`test/SuretyAttacks.t.sol`, `test/SuretyInvariant.t.sol`).
- Worst: The benchmark is plain full-range with no concentration adjustment. Any narrow range that wins a calm epoch earns 20% of the excess (`SuretyHook.sol:591-594`), with no band or own-range hurdle. Hard cap of 3 curators (`MAX_CURATORS = 3`, line 113). No hosted frontend; README status says "video to come".
- Unbacked/overclaimed: "157 contract tests, 98% coverage" and the "Verify in 30 seconds" slash event are not checkable offline. The agents-as-curators section (README) is framing, not a feature; nothing in the repo is agent-specific beyond the generic `setRange`.

**E3 Oath**
- Best: The cleanest benchmark proof. Benchmark equals a real full-range position "to the wei" on mainnet forks (F1/F2 in `test/fork/`), with a measured error budget that sets the 35 bps band and the size cap (README "Scaling beyond the cap"). 302 unit/fuzz tests plus 8 invariants, a Python reference model (`script/reference/oath_math.py`), and a 19,727-swap real-data replay (`demo/results/`).
- Worst: Narrowest product. One curator per vault and per pool, vault size capped at roughly 1% of TVL (`OathVault.sol:297`, README:295), and "Reputation-weighted AUM" is listed only under Roadmap (README:449). No wallet-usable app: the results page is a static chart of replay output. The 35 bps band means the benchmark is only a fair judge below the cap, by the README's own table (116 bps error at 10% TVL).
- Unbacked/overclaimed: "Mutation-checked" (README Testing section) has no script or artifact in the repo, unlike Zenith and Hurdle. "Partner integrations: none."

**E4 LostWax**
- Best: The most original framing: a free "wax" trial scored from real fee growth in `afterSwap` before any deposit is allowed (`src/LostWaxHook.sol:199-226`, `sculpt` 245, `cast` 284). Clean live app, deck, video, a judging map in the README.
- Worst: The qualification test is trivial to pass. `cast` only requires `strat > bench` after a 30-minute trial (`LostWaxHook.sol:284-296`), and the repo's own test `test_wax_concentratedRangeBeatsLazyLP` (`test/LostWaxHook.t.sol:56`) shows a narrow range beats the lazy LP. Concentration alone is paid as "alpha". There is no bond, no loss compensation, and spot-price valuation (README "Known limits"). Curators can run up to 16 free trials per pool (`MAX_TRACKED`, line 38) and cast whichever got lucky.
- Unbacked/overclaimed: "Proven before funded" and "no money at risk" overstate it: 30 minutes on testnet is not a proof of skill, and a lucky trial is the expected outcome of selection. "No oracle" is true, but spot price is exactly the weakness.

**E6 Cadra**
- Best: Honest status notes about what is not verified (README says the Reactive return callback has not been observed end to end). Reactive subscribe/callback wiring and its auth checks exist (`contracts/reactive/src/`).
- Worst: The core benchmark is broken. `getPaceValue` passes zero fee growth: `return PaceLib.computePaceValue(v.paceLiquidity, twapSqrtPrice, 0, 0);` (`contracts/src/CadraHook.sol:836`, with a comment at 833 saying fee accounting "remains a separate issue"). So the Pace has no fee income, and the hook values the vault at principal only. The product's central claim is not what the code does.
- Unbacked/overclaimed: README:129 "The Pace calculates exactly... including passive fee accrual" is false in code. README:279 calls `AUDIT.md` a "Formal Security & Threat Model Report" and ships an "audit firm engagement scope"; it is self-written. Test counts are stale (README says 47; I count about 88 test functions). "Capacity multiplier scales with verified track record" is a +1/-2 counter on a broken benchmark. The web `Leaderboard`/`Simulator` pages draw on `web/src/lib/mockData.ts`, despite the "No Dummy Data" heading.

## 3. If I could fund only one

Zenith (E1). It has the strongest mechanism (a same-pool twin that cannot be gamed by concentration), the hardest-to-fake evidence (a 57-vault mainnet study, scoring rules chosen by attack, 34-bug mutation check), and it publishes its own unsolved flaw instead of hiding it. Hurdle is a very close second and the better pick if the funder cares most about a usable product and a backer market.

## 4. Single biggest improvement for each entry ranked 2nd or lower

- **E2 Hurdle:** Replace the fee-APR cap in par with a fee-growth measure that wash trades cannot inflate (or make the hook track in-range fee growth directly), so "par" is exact like Oath's. This removes the main place where the benchmark is a heuristic. Second option: split `HurdleVault.sol` and get an outside human review.
- **E5 Surety:** Add a concentration-neutral hurdle (the vault's own untouched range, as Hurdle does, or a Zenith-style per-liquidity score) before paying the 20% performance fee at `SuretyHook.sol:591-594`. Then host the dashboard so judges can click it.
- **E3 Oath:** Ship the roadmap item that matches the theme: more than one competing curator per pool with capital following results. At present the theme's "curated LP network" and "reputation" are absent. Raising the 1% TVL cap would be second.
- **E4 LostWax:** Make `cast` hard to pass by luck: require a concentration-neutral excess (own-range hurdle) over a much longer or multi-window trial, and cap trials per curator. A bond that pays depositors on shortfall would turn the audition into real accountability.
- **E6 Cadra:** Wire real fee growth into `getPaceValue` (and fees into vault value) at `CadraHook.sol:836`, then prove the Reactive loop end to end on testnet. Without this, the product does not do what the README says.
