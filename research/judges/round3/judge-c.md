# UHI11 Hookathon — judge-c

Scores use the brief's 0–5 scale; total is weighted and shown out of 5.

| Rank | Entry | Original (30%) | Unique (25%) | Impact (20%) | Functionality (15%) | Presentation (10%) | Total |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | E1 Zenith | 4.8 | 4.7 | 4.6 | 4.7 | 4.8 | **4.72** |
| 2 | E2 Hurdle | 4.7 | 4.8 | 4.8 | 4.4 | 4.5 | **4.66** |
| 3 | E5 Surety | 4.5 | 4.3 | 4.4 | 4.5 | 4.1 | **4.38** |
| 4 | E3 Oath | 4.4 | 4.4 | 4.2 | 4.1 | 4.3 | **4.30** |
| 5 | E6 Cadra | 4.1 | 4.0 | 4.1 | 3.6 | 4.3 | **4.01** |
| 6 | E4 LostWax | 3.8 | 3.8 | 3.7 | 3.6 | 3.7 | **3.74** |

## E1 — Zenith
- Best: Strongly reasoned passive twin benchmark plus symmetric high-water-mark carry and bond-backed shortfall, implemented in a per-sleeve accounting model (`zenith/README.md:103-119`, `zenith/src/ZenithHook.sol:119-133`).
- Worst: The design's score deliberately abstracts away range price exposure; breaker is essential but separate, so performance is hard to explain to depositors (`zenith/README.md:117`).
- Unbacked/overclaimed: “track record that luck alone cannot build” is too strong: README itself says skill can take many periods and scores can be lucky (`zenith/README.md:7,78`).

## E2 — Hurdle
- Best: Combines par floor, hurdle carry, and transferable bond backing market in a coherent strategy economy; broad adversarial and invariant test suite (`hurdle/README.md:13-18`; `hurdle/test/BackedCurator.t.sol`, `hurdle/test/invariant/BackedCuratorInvariant.t.sol`).
- Worst: Complex economics and multiple moving benchmarks make it difficult to audit at a glance; operational risks grow with the feature set (`hurdle/src/HurdleVault.sol:526-565`).
- Unbacked/overclaimed: Live app fetch succeeded (HTTP 200); this confirms response only, not working wallet flows. Do not equate load with functional live product.

## E5 — Surety
- Best: Explicitly separates automatic first-swap accounting from permissionless liquidity movement; anchor, TWAP guard and frozen-slice behavior target real manipulation paths (`surety/src/SuretyHook.sol:284-294,371,449,499`).
- Worst: Settlement requiring a user or bot call means an epoch's enforcement is not inherently autonomous (`surety/src/SuretyHook.sol:32-33,499`).
- Unbacked/overclaimed: README coverage/test claims are broad; they establish local test quality, not live adoption or production safety (`surety/README.md:93`).

## E3 — Oath
- Best: Mature vault lifecycle with deposits, slippage bounds, bond withdrawal controls, rebalance and settlement, supported by unit, invariant and fork test organization (`Oath/src/OathVault.sol:177-254,363,407`; `Oath/test/`).
- Worst: Hook epoch opening is an explicit external operation, leaving the core cadence dependent on caller behavior (`Oath/src/OathHook.sol:67-89`).
- Unbacked/overclaimed: Claims of robust valuation should be read alongside the modeled valuation assumptions and test vectors, not treated as universal oracle truth (`Oath/src/libraries/ValuationLib.sol`; `Oath/test/vectors/valuation.json`).

## E6 — Cadra
- Best: Clear mandates and a concrete benchmark/bond design; hook has explicit create, deposit, rebalance, enforcement and settlement paths (`cadra/contracts/src/CadraHook.sol:271,399-403,458,496,533`).
- Worst: The core differentiator, cross-chain safety automation, is explicitly not verified end to end; README reports no callback observed (`cadra/README.md:45,86`).
- Unbacked/overclaimed: “sub-second” response, “guaranteed execution,” and elimination of keeper dependency are unsupported by the admitted missing callback evidence (`cadra/README.md:140-154`). Live-app check not requested for this entry.

## E4 — LostWax
- Best: Focused, understandable curator vault flow with explicit rebalance and share deposit/withdrawal operations (`LostWax/contracts/src/LostWaxHook.sol:326,385,433`).
- Worst: Smaller evidence surface than the top entries: tests are concentrated in hook and scripts, with no broad invariant/attack matrix (`LostWax/contracts/test/LostWaxHook.t.sol`, `LostWax/contracts/test/Scripts.t.sol`).
- Unbacked/overclaimed: Treat any claims beyond the demonstrated contract and tests as prototype-level; README and code do not establish the same breadth of comparative benchmark evidence as leaders (`LostWax/README.md`).

## Fund only one
Fund Zenith: its same-pool twin and symmetric bond-backed outcomes directly address how to distinguish skill from market luck.
It pairs the mechanism with unusually broad attack, invariant and audit-regression evidence (`zenith/README.md:16`).
Its core loop is the clearest fit for active management and curated liquidity.

## Biggest score increase for each entry ranked 2nd or lower
- E2 Hurdle: Publish a compact, independently reproducible economic model showing when par, untouched-range hurdle and backing claims agree under edge cases.
- E5 Surety: Add autonomous, measured settlement automation with end-to-end evidence, so protection does not wait on a caller.
- E3 Oath: Demonstrate epoch opening and settlement end to end without privileged/manual cadence steps.
- E6 Cadra: Complete and record the Reactive event-to-callback-to-enforcement loop; this validates its headline safety feature.
- E4 LostWax: Add invariant and adversarial tests for share pricing, curator limits and bond/shortfall behavior.
