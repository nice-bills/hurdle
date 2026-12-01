# Judge A: UHI11 "Active Management & Curated Liquidity"

Method: shallow clone (Hurdle fetched through the GitHub API at `ecc3e4d`, because its 65 MB clone stalled). I read each README and the core hook or vault, and counted the tests with grep. Tests were not run because forge is not installed here. Live URLs checked with curl; no wallet connected.

Context: all six entries build on the same idea. A curator is paid against a passive full-range benchmark and posts a bond that covers misses. So "original idea" mostly rewards what each entry adds on top of that idea. The biggest weakness they share: five of six score per unit of capital. A narrow range is leveraged liquidity, so in a calm market it beats full range per dollar without any skill. Only Zenith scores per unit of liquidity and tests that concentration alone scores zero.

## 1. Scores (0 to 5; weighted total out of 5)

| Rank | Entry | Original 30% | Execution 25% | Impact 20% | Function 15% | Presentation 10% | **Total** |
|---|---|---|---|---|---|---|---|
| 1 | E1 Zenith | 4.5 | 4.5 | 3.5 | 4.5 | 4.5 | **4.30** |
| 2 | E3 Oath | 3.5 | 4.5 | 3.0 | 4.0 | 4.5 | **3.83** |
| 3 | E2 Hurdle | 3.5 | 4.0 | 3.5 | 4.5 | 3.5 | **3.78** |
| 4 | E5 Surety | 3.5 | 4.0 | 3.0 | 2.5 | 3.5 | **3.38** |
| 5 | E4 LostWax | 3.5 | 2.5 | 2.0 | 3.5 | 4.0 | **3.00** |
| 6 | E6 Cadra | 2.5 | 2.0 | 2.0 | 2.5 | 2.5 | **2.28** |

## 2. Per entry

**E1 Zenith**
- Best: a real, funded control sleeve sits in the same pool, and the score is per unit of in-range liquidity (`src/ZenithHook.sol:752-779`). Concentration alone scores zero, and tests prove it (`test/ZenithScoring.t.sol:40,48`). Settlement uses symmetric high-water and low-water marks (`src/ZenithSettler.sol:204-245`). Reactive Network runs the keeper on chain. The repo has exactly the 122 tests the README claims.
- Worst: by its own admission, a range the price leaves is still not scored at zero, so a curator can farm fees up to its bond (README "Honest limits"). The hook is 37 bytes under the 24 KB limit, so that fix has nowhere to go. Depositors still carry the range's price exposure, which is never slashed.
- Overclaim: "a track record that luck alone cannot build over time" overstates what the code does. Symmetric settlement only cancels luck on average, and the README later admits a lucky run gets paid before it reverses. The mainnet study is also used as pitch evidence, but it has only 6 vaults and its confidence intervals all cross zero.

**E3 Oath**
- Best: the benchmark is measured, not just claimed. Mainnet fork tests F1/F2 show it matches a real full-range position to the wei. The 35 bps no-pay band comes from a measured error budget (F3). There are 330 test functions and coverage is 98 to 100%.
- Worst: the factory initializes a fresh, empty hooked pool for every vault (`src/OathFactory.sol:84`). The vault is then capped at 0.25% of that pool's active liquidity (`src/OathVault.sol:328`), so somebody else must supply about 400x the vault's size in a brand-new pool. One curator per vault. The benchmark is per unit of capital, so concentration bias goes unaddressed.
- Overclaim: "Exact without capital or heuristics" holds for the fees, but the README's own F3 shows up to 116 bps total-value error at 10% of TVL. That is exactly why the cap and the band exist. The site is a results page, not a working app.

**E2 Hurdle**
- Best: par (the passive full-range benchmark) is computed in closed form from block-open fee growth, so wash trades inside one block cannot move it (`test_hooklessPoolParIsWashable`). `ParHistory.sol` turns par into a public oracle that other protocols can compose with, which none of the other entries offer. The live dApp, keeper and firing story are on chain, with 208 test functions.
- Worst: par is per unit of capital (`src/HurdleVault.sol:700-711`). The repo's own `test/FeeCapAttack.t.sol:160` has an in-range ±120-tick vault earning +36% of NAV against par's 0.44% (an 82x concentration factor). Concentration is therefore paid as 20% carry, not skill. The README is a version soup (v3 to v7) and hard to read.
- Overclaim: "the curator guarantees depositors at least par" (README:13, and the app's meta description). The guarantee holds only while the bond lasts: v3 left depositors 0.77% below par (README:233). The fee cap also clips real fee bursts in the curator's favour, and only model-based audits have been done.

**E5 Surety**
- Best: one hook-owned pool with up to three competing curators. It adds a full-range anchor, a "freeze, never slash" breaker, and enforcement inside the swap. There are 11 invariants plus an attack table where every row has a named test (161 test functions).
- Worst: nothing is deployed. Milestone M7 (testnet, frontend, video) is "—" (README:25), so there is no live proof. The benchmark is per unit of capital (`src/SuretyHook.sol:574-577`), so a narrow curator in calm weeks earns a 20% fee for leverage.
- Overclaim: "The first LP manager who pays you back when they lose" (README:3). At least four other entries in this same hackathon do this.

**E4 LostWax**
- Best: a genuinely different twist. A strategy must win a zero-capital "wax" trial before it can take deposits (`sculpt`/`cast`, `contracts/src/LostWaxHook.sol:245-306`). The README is clean, and there is a video, a deck and a live app (HTTP 200).
- Worst: the trial is a phantom position credited with the pool's real `feeGrowthGlobal` (`LostWaxHook.sol:219-222`). Its liquidity never dilutes the pool, it lasts 30 minutes, and there is no bond. Any narrow range passes, and the entry's own `test/LostWaxHook.t.sol:56` (`test_wax_concentratedRangeBeatsLazyLP`) proves it. 31 tests.
- Overclaim: "must beat a passive LP… before anyone can deposit" is sold as proof of skill. In the code it proves only that the price stayed in range for 30 minutes. "Paid only on the outperformance" is true, but "outperformance" includes free leverage.

**E6 Cadra**
- Best: the curator's mandate is enforced on chain (band, width, concentration limits), and the capacity multiplier moves with the curator's track record. Of all six entries, this one comes closest to the theme's "reputation-weighted curation".
- Worst: the benchmark it calls the Pace leaves out fees entirely. `getPaceValue` passes `0, 0` for fee growth (`contracts/src/CadraHook.sol:836`), and vault NAV ignores uncollected fees (comment at :835). So "beat the Pace" means "beat full-range principal", which any in-range LP does.
- Overclaim: README:129 and the §5 formula say the Pace includes "passive fee accrual", and the code does not. README:141-142 claim "sub-second" and "guaranteed" Reactive execution, yet the README admits the loop has never been seen end to end. The badge says 47/47 tests, while I count 88 test functions. The LICENSE file it links to is missing.

## 3. If I could fund only one

**Zenith.** It is the only entry that measures curator skill per unit of liquidity against a real twin, which fixes the flaw every other entry ships with. It backs this with a 57-vault mainnet study, an attack on six candidate scoring rules, and audit regression tests. It is also live with keeperless Reactive automation, and it publishes its own unsolved hole instead of hiding it.

## 4. Single change that would most raise each lower-ranked score

- **Oath:** let a vault attach to an existing deep pool (or one shared pool), rather than a fresh empty pool per vault that is capped at 0.25% of its liquidity. As built, the impact score is pinned low.
- **Hurdle:** score per unit of in-range liquidity, or remove leverage from par, so carry stops paying for concentration. Add a test that a static narrow range earns zero carry in calm markets. Also replace "guarantees" with "covers up to the bond".
- **Surety:** deploy to Unichain Sepolia with the dashboard and bots running. With no live proof, functionality stays at 2.5.
- **LostWax:** make the wax trial pay for its claim. Score per unit of liquidity (or against the same range held passively), lengthen the trial, and require a bond, so `test_wax_concentratedRangeBeatsLazyLP` stops passing for a strategy with no skill.
- **Cadra:** put fee growth into the Pace (`CadraHook.sol:836`) and fees into vault NAV, then show one Reactive round trip completing on chain.
