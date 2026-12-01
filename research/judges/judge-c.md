# UHI11 independent judging — judge-c

Scores are 0–5; weighted total is out of 5. Local source paths below are repository-relative.

## 1. Scores and rank

| Rank | Entry | Idea (30%) | Execution (25%) | Impact (20%) | Function (15%) | Presentation (10%) | Total |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | E1 Zenith | 5.0 | 4.8 | 4.7 | 4.5 | 4.5 | **4.73** |
| 2 | E2 Hurdle | 4.8 | 4.6 | 4.8 | 4.7 | 4.6 | **4.70** |
| 3 | E3 Oath | 4.1 | 4.0 | 4.0 | 4.0 | 4.1 | **4.04** |
| 4 | E5 Surety | 4.2 | 3.8 | 4.0 | 3.8 | 3.8 | **3.93** |
| 6 | E6 Cadra | 4.1 | 3.7 | 3.8 | 3.6 | 4.2 | **3.88** |
| 5 | E4 LostWax | 4.3 | 3.8 | 3.7 | 3.5 | 4.2 | **3.93** |

Rank order after applying weights: E1 Zenith, E2 Hurdle, E3 Oath, E5 Surety, E4 LostWax, E6 Cadra.

## 2. Per entry

### E1 Zenith
- Best: Passive twin shares the same swaps and settlement measures per-liquidity excess, with symmetric carry and bond losses; unusually deep evidence and attack/invariant coverage (`README.md`; `src/ZenithHook.sol`; `src/ZenithSettler.sol`; `test/ZenithScoring.t.sol`, `test/ZenithAttacks.t.sol`).
- Worst: Narrow scope (four sleeves, four ranges) and multi-period score/bond rules are hard to explain and test against adverse real-world paths.
- Overclaim: README's live Reactive cron and full frontend workflow are not established merely by the core tests; their evidence is deployment-specific.

### E2 Hurdle
- Best: Closed-form passive benchmark plus shortfall-backed curator carry makes “par” concrete; extensive regression, replay and invariant tests (`README.md`; `src/HurdleVault.sol:246-342,520`; `test/ParHistory.t.sol`, `test/Replay.t.sol`, `test/invariant/HurdleInvariant.t.sol`).
- Worst: Highly complicated payout/benchmark machinery raises serious review burden; live tests on two selected weeks do not establish broad strategy results.
- Overclaim: “never below par” only covers the stated 166 hourly settlements and listed periods, not all withdrawal timing or market conditions (`README.md`, Proof).

### E3 Oath
- Best: Straightforward performance-bonded vault with explicit math specification and reference model; core deposit/withdraw/settle paths are covered (`README.md`; `src/OathVault.sol:177-254,407`; `test/unit/OathVault.Settle.t.sol`).
- Worst: Similar benchmark-and-bond design to Hurdle, with less differentiated evidence in the materials reviewed.
- Overclaim: A live results page is listed, but that alone does not demonstrate the full deployed lifecycle or performance claims (`README.md:9`; `test/unit/`).

### E5 Surety
- Best: Combines benchmark settlement with bounded curator ranges, rebalance caps, freeze logic, and a full-range anchor; extensive fuzz/invariant/attack tests (`src/SuretyHook.sol`; `test/SuretyInvariant.t.sol`, `test/SuretyAttacks.t.sol`, `test/SuretyBreaker.t.sol`).
- Worst: Many interacting controls and token-denominated bond/valuation assumptions make behavior less legible; no standout independent performance evidence found.
- Overclaim: “reallocation” and strategy quality are mechanisms, not proof that capital improves returns; tests establish contract behavior, not curator skill.

### E6 Cadra
- Best: Clear mandate/“Pace” product framing and practical queued vault flow; good focused tests for oracle, mandate, settlement and invariants (`README.md`; `contracts/src/CadraHook.sol:399-533`; `contracts/test/CadraHook.invariant.t.sol`).
- Worst: Main differentiator depends on cross-chain enforcement, yet the README explicitly says callback delivery and return enforcement have not been observed end to end.
- Overclaim: Reactive safety loop is not verified; README itself reports `lastEnforceResult = false` and zero timestamp, so avoid treating it as operationally proven.

### E4 LostWax
- Best: Trial-before-funding is a strong curation twist: strategy is judged on real swaps before depositors take exposure (`README.md`; `contracts/src/LostWaxHook.sol:189,385,433`).
- Worst: Trial scoring and later live vault performance are different stages; a short winning trial can select luck, and reviewed test surface is comparatively small (`contracts/test/LostWaxHook.t.sol`).
- Overclaim: “Only winners go live” is a selection rule, not evidence that the winner will continue to beat passive after funding (`README.md`).

## 3. Fund only one

Fund **E1 Zenith**. It most directly addresses curator skill measurement with a same-pool passive twin and aligned upside/downside, and it supports the thesis with substantial code-level evidence, including attack and invariant tests. The scoring model is still complex and deserves independent audit before real funds.

## 4. Best single improvement for each runner-up

- E2 Hurdle: Publish a reproducible, multi-market walk-forward replay that includes adverse deposit and withdrawal timing, not only selected windows.
- E3 Oath: Demonstrate independently reproducible out-of-sample benchmark results and match each README claim to a named test.
- E5 Surety: Add a public, reproducible strategy replay proving that its allocation and breaker rules beat a passive control after costs.
- E6 Cadra: Verify and document one complete live Reactive event → callback → enforcement cycle.
- E4 LostWax: Require a longer, preregistered trial across different market regimes and report false-positive rates before enabling deposits.

## Live app checks

Hurdle app returned HTTP 200 on 2026-12-01. Oath site request timed out from this environment; live load could not be confirmed. No wallet was connected.
