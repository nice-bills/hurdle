# UHI11 Hookathon — Round 4 independent judging

Weighted total = sum(score × rubric weight). Scores reflect code and tests inspected; no README claim was accepted without a matching test or code path.

## 1. Scores

| Rank | Entry | Originality | Execution | Impact | Functionality | Presentation | Weighted |
|---:|---|---:|---:|---:|---:|---:|---:|
| 1 | E1 Zenith | 4.5 | 4.5 | 4.0 | 4.5 | 4.5 | 4.40 |
| 2 | E2 Hurdle | 4.0 | 4.5 | 4.5 | 4.0 | 4.5 | 4.28 |
| 3 | E5 Surety | 3.5 | 4.5 | 4.5 | 4.0 | 4.5 | 4.13 |
| 4 | E4 LostWax | 4.5 | 3.5 | 4.0 | 4.0 | 4.5 | 4.08 |
| 5 | E3 Oath | 3.5 | 4.0 | 4.0 | 3.0 | 4.0 | 3.70 |
| 6 | E6 Cadra | 3.0 | 3.5 | 3.5 | 3.0 | 4.0 | 3.33 |

## 2. Per-entry notes

### E1 Zenith

**Strengths**
- Goes beyond the shared bond-and-passive-twin idea: scores liquidity timing against the control’s per-liquidity result, settles symmetrically, and adds a drawdown breaker. See zenith/README.md (“The score”, “The circuit breaker”) and zenith/test/ZenithScoring.t.sol.
- Security claims map to concrete attack tests: same-block price push, wash trading, deposit sandwich, and slash sandwich (zenith/test/ZenithAttacks.t.sol:53-191).
- App endpoint returned HTTP 200; README links deployed hook and Reactive transactions.

**Weaknesses**
- The README itself admits a static range that exits range can still be scored poorly; a breaker limits losses but does not make the skill measure risk-adjusted (zenith/README.md, “A static range the price leaves”).
- Large model and evidence claims were not independently reproduced in this pass; the test suite was inspected but not run.

### E2 Hurdle

**Strengths**
- Strong practical twist: exact passive par protects depositors while a separate, concentration-neutral hurdle gates curator carry; backed-curator shares let third parties fund bonds. Tests named for par replay, carry, wash bounds, and late backers map to those claims (hurdle/README.md, “Claim | Test”; hurdle/test/BackedCurator.t.sol:134-189).
- Exposes par history for other protocols and documents the main exploit boundaries plainly (hurdle/src/ParHistory.sol; hurdle/README.md, “Honest limits”).
- App and keeper health endpoints returned HTTP 200; README includes a live firing and reclaim transaction.

**Weaknesses**
- Wash resistance is explicitly conditional on third-party pool depth; the project says it is not proved if an attacker supplies that depth or liquidity later leaves (hurdle/README.md, “The wash bound has holes”).
- Multiple contract generations and a very large vault contract increase review and maintenance cost (hurdle/src/HurdleVault.sol, 1,135 lines). No tests were executed here.

### E3 Oath

**Strengths**
- Clear on-chain counterfactual using fee-growth reads and closed-form full-range math; fork tests include a fuzzed wash-trading attack (oath/src/libraries/BenchmarkLib.sol; oath/test/fork/Attacks.t.sol:49-95).
- Good public evidence: real-pool fork checks and replay tests make claims more falsifiable than a demo alone (oath/test/fork/F1_Identity.t.sol, F2_History.t.sol, F3_Replay.t.sol).

**Weaknesses**
- It pays for beating full-range total return over an epoch, so concentrated risk can look like skill when the market favors the chosen range; the fixed tolerance reduces noise but is not a risk adjustment (oath/README.md, “How Oath works”).
- The README’s strongest evidence depends on a fork pinned to specified blocks. The live app returned HTTP 200, but I did not verify its wallet flow.

### E4 LostWax

**Strengths**
- Most distinct route beyond the shared core: a curator proves a strategy in an unfunded “wax” trial before depositors can fund it. Contract tests cover qualification, rejection, out-of-range behavior, and casting (lostwax/contracts/test/LostWaxHook.t.sol:47-101).
- Fixed mandates and permissionless recentering reduce curator discretion after a trial; a live app endpoint returned HTTP 200 (lostwax/README.md, “How it works”).

**Weaknesses**
- A brief 30-minute trial can select lucky strategies, then exposes depositors to future losses without a curator bond; this is selection bias, not durable proof of skill (lostwax/README.md, “Try it”; LostWaxHook.sol:56,244).
- The test explicitly shows a concentrated range beating the lazy LP, so the shared benchmark may reward range exposure during favorable flow (lostwax/contracts/test/LostWaxHook.t.sol:56). Tests were not run.

### E5 Surety

**Strengths**
- Best treatment of the benchmark manipulation question: full-range anchor plus a depth guard limits fee-growth inflation in thin pools; freeze checks use a TWAP and stop the benchmark’s fee accrual when frozen (surety/src/SuretyHook.sol:324-363,534-575,807; surety/src/libraries/ScoreLib.sol:42-46).
- Broad fuzz, invariant, attack, and boundary suites are named and organized; README also gives concrete testnet freeze and slash transactions (surety/test/SuretyAttacks.t.sol, SuretyInvariant.t.sol, SuretyFuzz.t.sol).

**Weaknesses**
- The full-range comparator still makes the contract’s outcome sensitive to strategy risk and path, not only skill; the breaker caps but cannot remove that tradeoff.
- It is a one-pool, test-token testnet deployment with no external audit reported (surety/README.md, “Status” and “Tests”). App usability was not checked.

### E6 Cadra

**Strengths**
- Adds explicit curator mandates (price band, concentration, range width, loss limit) and combines them with bonds and a Pace benchmark (cadra/contracts/src/CadraHook.sol:271-320; cadra/contracts/src/libraries/MandateLib.sol).
- Includes Pace math fuzz tests and hook invariant tests (cadra/contracts/test/PaceLib.t.sol:28-65; CadraHook.invariant.t.sol); strong architecture and deployment documentation.

**Weaknesses**
- The README says the current Reactive event-to-callback-to-enforcement loop has not been observed end to end; live event emission alone does not prove automated enforcement (cadra/README.md:70-88).
- The shared passive benchmark and bond are less distinctive than the top entries, and I could not verify a usable live app from the submitted materials.

## 3. Funding choice

I would fund Zenith. Its per-liquidity timing score, control sleeve, symmetric bond settlement, attack-focused tests, and public automation are the most complete answer to paying for curator skill rather than exposure. Funding should be milestone-based on an independent replay of its research claims and a review of the admitted out-of-range scoring weakness.

## 4. E2: highest-value changes before Dec 3

1. Publish a compact, independently reproducible wash-bound result that covers attacker-supplied depth and liquidity removal, or narrow the deposit guarantee to the proven conditions.
2. Run and publish the full v9 test suite and a focused live deposit → settle → bond payout/reclaim demo from a fresh wallet; include exact commands and transaction links.
3. Reduce reviewer friction: designate one canonical vault version, document the key settlement and share-accounting invariants beside it, and keep older versions clearly marked as historical.

## Verification limits

I read each README, the core contract paths, and representative tests, checking claim-to-test names. I did not run forge test in any clone, perform a human or automated security audit, or complete interactive wallet flows. The five supplied app/health URLs returned HTTP 200 to a basic fetch; that does not establish that their full interfaces work. Cadra’s own README says its cross-network enforcement callback remains unverified.
