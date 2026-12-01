# UHI11 round 2: judge-a

Weights: Original idea 30%, Unique execution 25%, Impact 20%, Functionality 15%, Presentation 10%. Scores 0 to 5.
Repos were read on disk at their latest versions. Every live URL was fetched and loaded (HTTP 200). I did not connect a wallet.

## 1. Scores (ranked)

| Rank | Entry | Idea (30) | Execution (25) | Impact (20) | Function (15) | Presentation (10) | **Weighted** |
|---|---|---|---|---|---|---|---|
| 1 | E1 Zenith | 5.0 | 5.0 | 4.0 | 5.0 | 4.5 | **4.75** |
| 2 | E2 Hurdle | 4.5 | 4.5 | 4.0 | 4.5 | 4.0 | **4.35** |
| 3 | E3 Oath | 3.5 | 4.5 | 3.0 | 4.0 | 4.5 | **3.83** |
| 4 | E5 Surety | 4.0 | 4.0 | 3.0 | 3.5 | 3.5 | **3.68** |
| 5 | E4 LostWax | 3.5 | 2.5 | 2.5 | 3.5 | 3.5 | **3.05** |
| 6 | E6 Cadra | 3.0 | 1.5 | 2.5 | 2.0 | 2.5 | **2.33** |

## 2. Per entry

**E1 Zenith**
- Best: the benchmark is a real passive control sleeve in the same pool, and scoring is per unit of in-range liquidity, so concentration alone scores about zero. The code matches the README: `src/ZenithHook.sol:767` computes `skill - expected - drift` against `controlIndex`. Settlement uses symmetric high-water and low-water marks, capped at the bond held through the period (`src/ZenithSettler.sol:204-245`). I counted 122 tests, which matches the README exactly, plus a 34-bug mutation script (`script/mutation.sh`). The Reactive cron callbacks are live.
- Worst: the core scoring is wrong once the price leaves a curator's range. The README admits this (README:175-181): the score then depends on when checkpoints fall, the audit showed +74.94 versus -1.94 depending on who pokes, and a curator can farm up to its bond. The control also needs real capital that anyone can withdraw, and a pool holds at most 3 curators (`MAX_SLEEVES = 4`, `ZenithHook.sol:44`).
- Unbacked or overclaimed: the headline "concentration alone scores zero" is only true while the price stays in range. The scoring table (README:56-64) comes from a model that never leaves range, and the README admits this further down. The mainnet vault study and breaker replay are offline Python (`evidence/`), not on-chain proof.

**E2 Hurdle**
- Best: two layers of benchmark. Par is computed in closed form from the pool's own fee counters, and the shortfall is paid 100% from the bond. A "lazy twin" of the narrowest range held during the epoch is the carry hurdle (`src/HurdleVault.sol:750-762`, narrowed at `:992`), so leverage earns no carry. This is pinned by `testFuzz_staticRangeNeverEarnsCarry` (`test/ConcentrationCarry.t.sol:82`). It is the only entry that ships a working market in curator reputation: `BackedCurator`/`hBACK`, with an invariant suite. The live app, keeper health endpoint and backed-vault page all load.
- Worst: the deal for curators is harsh by construction. Par is per capital, so any concentrated range that falls behind it in a trend pays out of the bond. The README's own economics show an average curator burns more than half its bond in 7 days. Deposits are open only 5 minutes per hour (`DEPOSIT_WINDOW = 300`, `HurdleVault.sol:77`). The lazy twin credits full fee growth as if always in range (`:759`), which overstates the hurdle for ranges the price has left.
- Unbacked or overclaimed: "par matches within 0.001 bp at every settlement" is checked by an offline script (`data/par_check.py`, run from `e2e.sh`), not by a forge assertion. The "Typical curator vault" column in the comparison table is a straw man with no sources.

**E3 Oath**
- Best: the strongest proof that the benchmark is correct. Fork tests on mainnet ETH/USDC v4 show it equals a real full-range position to the wei (`test/fork/F1_Identity.t.sol`). The 35 bps band is derived from a measured error budget (F3), not picked. Coverage is 98% and the settlement library is small and clean (`src/libraries/SettlementLib.sol:41-64`).
- Worst: scoring is per capital against full range, with no adjustment for concentration and no high-water mark. A tight range collects a fee in calm, choppy epochs and pays out of the bond in trends for leverage alone, and the entry's own backtest shows this (the tight curator was paid $2.62 while losing $498). There is one curator per vault, deposits are locked for the whole epoch, and the theme's "reputation-weighted" part is only on the roadmap.
- Unbacked or overclaimed: "Curators only earn a fee when they beat a passive LP" is literally true, but it pays for leverage as if it were skill. There is no interactive app: the site is a static results page, about 930 bytes on load.

**E5 Surety**
- Best: the most complete multi-curator design. Slices of one hook-owned pool are reallocated each epoch from the worst performer to the best (`src/SuretyHook.sol:650-666`, `:700-712`), which is real reputation-weighted curation. It also has a breaker that freezes without slashing, a full-range anchor, a thin-pool fee-growth guard, and 168 test functions with 11 invariants. The freeze and slash are recorded live on testnet.
- Worst: the hook owns all liquidity in its pool and blocks outside LPs, which makes it a closed fund rather than a composable pool. Swap gas is about +40k over a hookless pool (161,771 vs 121,167) on almost every swap. Settlement slashes 100% of the shortfall but pays only 20% of gains, with no high-water mark (`:584`, `:593`), against a per-capital benchmark. That is why even the "careful" wide curator was slashed 3,402 mUSDC in the live 15% drop: leverage was punished, not skill.
- Unbacked or overclaimed: the tagline "the first LP manager who pays you back when they lose" is not true in this field. There is no hosted app and the demo video is "to come". A slice of each slash goes to whoever calls `settle` (`:587`), so depositors do not receive the full slash.

**E4 LostWax**
- Best: the most original framing. A free "wax" shadow trial is scored in `afterSwap` from real fee growth before anyone can deposit, and the alpha fee uses a high-water mark (`src/LostWaxHook.sol:485-524`). The live app loads, and 31 tests match the README.
- Worst: the trial gate is easy to game. A strategy is cast if it is one wei ahead after 30 minutes (`:293`), it is compared per capital against full range (so any narrow range wins in a quiet window), trials are free, and a pool allows 16 of them. That makes it a lottery with survivorship bias, plus a way to block the slots for 30 minutes at a time. There is no bond, so curators risk nothing. Prices are spot prices with only a 200-tick same-block guard.
- Unbacked or overclaimed: "Proven before funded" and "verifiable curation" are not supported. A 30-minute per-capital trial proves nothing statistically. The shadow also earns nothing on any swap that crosses its range edge (`:221`), so the shadow does not equal a real position.

**E6 Cadra**
- Best: the right set of pieces (a Pace benchmark, an on-chain mandate that reverts out-of-bounds rebalances, deficit carry, bond-scaled capacity), and a Reactive callback contract with proper dual authentication.
- Worst: the benchmark has no fees in it. `getPaceValue` passes `0, 0` fee growth (`contracts/src/CadraHook.sol:836`), so the Pace is principal only, and any vault that earns fees "beats" it. `settle` loops over a deposit queue anyone can grow (`:633`), so the queue can be filled until settlement runs out of gas.
- Unbacked or overclaimed: (a) "including passive fee accrual" (README:129) is contradicted by `CadraHook.sol:836`. (b) The README says a `BandLeft` event makes the callback "automatically park the vault into the full-range Pace", but `enforce` (`:496-531`) never reads `bandLeft` and parks only on a shortfall. (c) "Shares locked at deposit time" (README:133) is wrong: shares are minted at settlement NAV (`:633-645`). (d) "Sub-second ... within ~1 second" (README:141), while the README itself says the Reactive loop has never been observed end to end. (e) The "47/47" test badge does not match 88 test functions on disk. There is no hosted app.

## 3. If I could fund only one

**Zenith.** It is the only entry whose score cannot be gamed by concentration alone while the price is in range, it measures against a live twin rather than a model, and it pays symmetrically on new highs and new lows.
Its engineering habits are the best in the field: a mutation-tested suite, an external audit with regression tests, and live Reactive automation. Its worst flaw is documented and bounded by the bond.
The open problem (scoring once the price leaves the range) has a clear fix: a counterfactual per range.

## 4. Single change that would most raise each score

- **E2 Hurdle:** make the par shortfall concentration-neutral too, for example by paying the bond out only for the loss beyond the lazy twin. Curators would then stop burning their bonds on leverage in trends, which is the entry's biggest economic weakness. Also add a forge test that asserts the 0.001 bp par replay.
- **E3 Oath:** score per unit of in-range liquidity, or add a lazy-twin hurdle like E2's, so tight ranges stop being paid for leverage. Add a cumulative high-water mark across epochs.
- **E5 Surety:** add a high-water mark and make the payout symmetric (20% of shortfall against 20% of gains, both capped at the bond), or score against a twin of the curator's own range, so careful curators are not slashed for being concentrated in a trend.
- **E4 LostWax:** require a bond at cast, and gate casting on a statistically meaningful margin over a longer trial, scored per unit of liquidity rather than per capital. The audition is currently a lottery.
- **E6 Cadra:** pass real fee-growth deltas into `getPaceValue` (`CadraHook.sol:836`) and count the vault's uncollected fees. Then the core benchmark claim becomes true.
