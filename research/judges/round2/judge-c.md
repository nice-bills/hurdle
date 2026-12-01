# UHI11 Round 2 — Judge C

Scores are 0–5; weighted total is on a 5 point scale. Source paths refer to the supplied judging checkout.

## Scores

| Rank | Entry | Original (30%) | Execution (25%) | Impact (20%) | Functionality (15%) | Presentation (10%) | Total |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | E1 Zenith | 4.8 | 4.8 | 4.6 | 4.4 | 4.5 | **4.66** |
| 2 | E2 Hurdle | 4.5 | 4.6 | 4.5 | 4.2 | 4.4 | **4.47** |
| 3 | E5 Surety | 4.1 | 4.2 | 4.0 | 4.0 | 4.0 | **4.08** |
| 4 | E3 Oath | 4.0 | 4.0 | 3.9 | 3.7 | 4.2 | **3.96** |
| 5 | E6 Cadra | 4.0 | 3.5 | 3.8 | 3.0 | 4.2 | **3.69** |
| 6 | E4 LostWax | 3.2 | 3.2 | 3.1 | 3.0 | 3.4 | **3.18** |

## E1 — Zenith
- Best: the same-pool passive twin plus per-liquidity performance scoring is unusually well-motivated and has focused tests (`zenith/src/ZenithHook.sol`, `test/ZenithBenchmark.t.sol`, `test/ZenithScoring.t.sol`).
- Worst: complexity and reliance on a multi-contract Reactive/keeper system make the real deployment harder to assess; claims of live operation rely mainly on supplied transaction links (`README.md` deployment/evidence sections).
- Unbacked/overclaimed: evidence claims of strong scoring discrimination are based on a specific historical dataset/model; they do not prove future curator skill. The README itself notes range-leaving limits.

## E2 — Hurdle
- Best: broad, coherent curator backing, vault, oracle/history, and hook implementation, with targeted hook/vault/replay/attack tests (`hurdle/src/HurdleHook.sol`, `src/HurdleVault.sol`, `test/ProofClaims.t.sol`, `test/Replay.t.sol`). Live app returned HTTP 200.
- Worst: feature breadth obscures the minimal end-to-end user path; contracts and many versioned scripts add review burden.
- Unbacked/overclaimed: live app loading does not establish working wallet actions or deployed-contract parity. Treat performance/security claims as unproven absent corresponding test evidence.

## E5 — Surety
- Best: strong breadth of focused tests, including fuzz, invariant, boundary, attack, settlement, and access coverage (`surety/src/SuretyHook.sol`, `src/SuretyShares.sol`, `test/SuretyInvariant.t.sol`, `test/SuretyAttacks.t.sol`).
- Worst: the README's feature pitch needs clearer demonstration of how curator reputation scores are earned and affect real capacity/fees.
- Unbacked/overclaimed: audit/production-readiness implications are not established by the existence of an `audit/` directory; the on-chain outcomes need verification beyond tests.

## E3 — Oath
- Best: modular hook/vault/factory design and a meaningful benchmark/settlement model; tests include fork, attacks, and replay (`Oath/src/OathHook.sol`, `src/OathVault.sol`, `src/libraries/BenchmarkLib.sol`, `test/fork/Attacks.t.sol`). Live site returned HTTP 200.
- Worst: live page availability is not proof of contract interaction or deployed end-to-end behavior; breadth of demo data risks looking more complete than the tested contract path.
- Unbacked/overclaimed: historical replay outputs and simulation results do not prove live strategy returns or production reliability.
- Biggest score lift: publish one reproducible end-to-end test that deposits, rebalances, settles, and verifies the benchmark fee against the deployed configuration.

## E6 — Cadra
- Best: immutable mandate constraints, bond-backed shortfall, and a defined Reactive callback safety flow are a strong fit for curated liquidity (`cadra/contracts/src/CadraHook.sol`, `src/libraries/MandateLib.sol`, `contracts/test/CadraHook.t.sol`).
- Worst: README explicitly says the key cross-chain event-to-callback loop has not been observed; `lastEnforceResult = false` and timestamp zero are material functionality gaps (`cadra/README.md`, Reactive confirmation section).
- Unbacked/overclaimed: claims of autonomous rapid enforcement and guaranteed callback delivery are contradicted by the README's own unverified end-to-end status.
- Biggest score lift: demonstrate and test the full live Reactive callback from band breach through successful parking, including failure/retry handling.

## E4 — LostWax
- Best: a clear shadow-liquidity framing and a compact hook surface make the concept easy to understand (`LostWax/contracts/src/LostWaxHook.sol`).
- Worst: evidence of depth is thin beside the other entries: the contract test surface is mainly `LostWaxHook.t.sol` and `Scripts.t.sol`.
- Unbacked/overclaimed: any claim of durable strategy benefit needs direct contract-level tests demonstrating benchmark-relative outcomes, not only the frontend or pitch.
- Biggest score lift: add benchmark and adversarial tests proving fee and loss accounting across deposits, withdrawals, and price movement.

## Fund only one
Fund **E1 Zenith**: its twin benchmark directly targets the core fairness problem, and its claims have unusually specific scoring, invariant, attack, and breaker tests.
