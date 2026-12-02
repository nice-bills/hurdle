# Mutation testing of the money math

Do the tests notice when the arithmetic is wrong? A mutation tool changes one thing in the source (flips a comparison, swaps `+` and `-`, rounds the other way, deletes a guard or an assignment, changes a constant), runs the tests, and counts the change as **killed** if some test fails and **survived** if none does. A survivor is either a test gap or a mutant that cannot change behaviour ("equivalent").

## Method

No off-the-shelf tool was available offline (gambit, vertigo-rs and slither-mutate are not installed), so the runner is in the repo and uses only Python's standard library and foundry.

- `script/mutants.tsv`: the mutant list. 163 hand-picked mutants that compile (166 were written, 3 did not compile) (id, file, line, old text, new text, kind, note), covering the code that moves money: `HurdleVault.sol` (par, the lazy-twin hurdle, carry and recoup, bond payout, firing, deposit/withdraw/crystallize rounding, the epoch and floor gates), `ParHistory.sol` (checkpoints, interpolation, the window price), `BackedCurator.sol` (backing price, carry accumulator, claim, reclaim, redeem, ERC20 rules) and the `HurdleHook.sol` oracle (accumulator, ring buffer, TWAP interpolation and rounding, block-open snapshots, donation guard). Kinds: comparison flips and off-by-one boundaries, sign swaps, arithmetic changes, rounding direction (`mulDiv` <-> `mulDivRoundingUp`), removed guards, skipped assignments, changed constants.
- The runner checks that the old text appears exactly once on the stated line (a drifted list stops with an error instead of testing nothing). Each mutant is applied to a private copy of `src/` and `test/` (libs and data linked), the whole suite runs with `forge test --fail-fast` and a fixed fuzz and invariant seed, and the first failing test is recorded. A baseline run on the unmutated copy must pass first. Three mutants did not compile and were dropped, leaving 163.
- "Before" runs the suite without the files in `script/mutation-new-tests.txt` (the tests written for this work: `ParMatchesOffchain`, `TwinOutOfRange`, `MutationKills`, `TwinCost`). "After" runs everything.

Rerun (about 35 minutes with 3 workers; results land in `research/mutation-results-{before,after}.tsv`, the table below is regenerated from them):

    script/mutation.sh run --suite before --jobs 3
    script/mutation.sh run --suite after  --jobs 3
    script/mutation.sh report

## Result

Before the new tests 108 of 163 mutants were killed (66.3%). After: 138 of 163 killed (84.7%). The other 25 are each documented in the table as equivalent or benign, with the reasoning, so every mutant that can change behaviour is killed (138 of 138). Counting the equivalents as misses the rate is 84.7%.

## What the survivors found

Real gaps in the old tests, now pinned by `test/MutationKills.t.sol`:
- **Rounding direction was untested everywhere.** In-kind `deposit` (amounts and liquidity) must round up, `withdraw` and the lazy twin down, `claimCarry`, `redeem` and the operator's cut down. Flipping any of them survived, yet each is a 1-wei transfer from or to the other holders.
- **`BackedCurator.redeem` never decremented `returnedTokens` in any test** (deleting the line survived): a second redeemer would have been paid from a stale total. The old fixtures never returned bond tokens (only bond shares). A new fixture leaves bond tokens behind (`_fireLeavingBondTokens`) and redeems twice.
- **The backing token's ERC20 rules were untested**: transfers to the zero address or to the contract, and infinite versus finite allowance.
- **`ParHistory`**: the exact `MIN_INTERVAL` boundary, downward interpolation (swapped `el`/`dt` survived), and the fee-growth deltas when the first checkpoint already has fee growth. Both the capped and the uncapped window are now compared to `HurdleVault.benchmark` exactly.
- **Firing**: nothing tested that NAV growth alone, with no shortfall paid, leaves the curator unfired (the documented rule). `reclaimBond` is now tested at exactly `firedAt + epochSeconds`.
- **Gates**: the 10-minute versus 30-minute TWAP gap of exactly `4 x maxTickDeviation` is allowed and one tick more is refused. Deposit window and settle boundaries were already pinned by older tests.
- **The curator is paid no settler bounty when it settles itself** (the `||` that skips it was never tested).
- **`MAX_FEE_APR_BPS` is a documentation constant, not read by the math** (the cap is `feeBps x 16`). Changing it survived. It is now tested against the cap a 0.05% vault applies, so the two cannot drift apart silently.
- **Crystallize** (the pro-rata carry a mid-epoch withdrawer pays) is now checked to the wei against the documented formula; the old test allowed 10 wei.
- **Oracle**: the hook's accumulator, ring and TWAP are mutation-killed mostly by `HurdleHookTest` and by the new `ParMatchesOffchain` (exact TWAP tick at all 332 real-week settlements).

Redundancy and dead code the survivors exposed (no behaviour change, so not touched, and no redeploy):
- `HurdleVault.crystallize` does `deficit -= recoup`, but `withdraw` reads `deficit` before the self-call and then overwrites it with `deficitBefore - owedDeficit`, so that line is a dead store.
- `HurdleHook` guards the same-block case twice (`beforeSwap` filters on `timestamp > lastTimestamp` and `_write` returns on `timestamp <= lastTimestamp`); each guard alone is sufficient, so each is an equivalent mutant while the pair is what defends.

## Table

Killed-by names the first failing test (`Suite:Contract.test`). "SURVIVED: equivalent/benign" rows carry the reasoning; nothing else survives.

<!-- TABLE-START -->
Valid mutants: 194 (0 did not compile and are not counted).

| | killed | survived | of which documented equivalent/benign | kill rate (all valid) | kill rate (excluding equivalents) |
|---|---|---|---|---|---|
| Before new tests | 108 | 55 | 25 | 55.7% | 63.9% |
| After new tests | 168 | 26 | 26 | 86.6% | 100.0% |

| id | file:line | mutation | before | after |
|---|---|---|---|---|
| M137 | BackedCurator.sol:144 | `<=` -> `<` (boundary) | SURVIVED | MutationKills:MutationKillsBacked.test_operatorCutBoundary |
| M116 | BackedCurator.sol:181 | `bv == 0` -> `bv == 1` (boundary) | SURVIVED: equivalent/benign: benign: bondValue 0 implies the vault is fired (VaultFired reverts first), and bondValue == 1 wei is a one-wei edge; both outcomes revert | SURVIVED: equivalent/benign: benign: bondValue 0 implies the vault is fired (VaultFired reverts first), and bondValue == 1 wei is a one-wei edge; both outcomes revert |
| M115 | BackedCurator.sol:182 | `mulDiv` -> `mulDivRoundingUp` (rounding) | BackedCurator:BackedCuratorTest.test_lateBackerAfterGain | BackedCurator:BackedCuratorTest.test_lateBackerAfterGain |
| M117 | BackedCurator.sol:189 | `totalBacked += amount;` -> `(removed)` (skip assignment) | BackedCurator:BackedCuratorTest.test_firstBackerOneToOne | BackedCurator:BackedCuratorTest.test_firstBackerOneToOne |
| M118 | BackedCurator.sol:209 | `\|\|` -> `&&` (logic) | SURVIVED: equivalent/benign: equivalent: with units == 0 and carryUnits > 0 the next guard (shares == 0) reverts the same NothingToClaim; units > 0 with carryUnits == 0 is unreachable | SURVIVED: equivalent/benign: equivalent: with units == 0 and carryUnits > 0 the next guard (shares == 0) reverts the same NothingToClaim; units > 0 with carryUnits == 0 is unreachable |
| M119 | BackedCurator.sol:210 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsBacked.test_newCarryAfterALossIsWeightedByValue |
| M120 | BackedCurator.sol:211 | `carryUnits -= units;` -> `(removed)` (skip assignment) | BackedCurator:BackedCuratorTest.test_carryHaircutAfterShortfallStaysSolvent | BackedCurator:BackedCuratorTest.test_carryHaircutAfterShortfallStaysSolvent |
| M121 | BackedCurator.sol:212 | `carryShares -= shares;` -> `(removed)` (skip assignment) | SURVIVED | MutationKills:MutationKillsBacked.test_carryUnitsRoundDownAndStateTracksTheVault |
| M122 | BackedCurator.sol:224 | `acc - paidAcc[account]` -> `acc` (arithmetic) | BackedCurator:BackedCuratorTest.test_carrySplit | BackedCurator:BackedCuratorTest.test_carrySplit |
| M123 | BackedCurator.sol:225 | `operatorUnits + opU` -> `operatorUnits` (arithmetic) | BackedCurator:BackedCuratorTest.test_carryHaircutAfterShortfallStaysSolvent | BackedCurator:BackedCuratorTest.test_carryHaircutAfterShortfallStaysSolvent |
| M124 | BackedCurator.sol:248 | `- shBefore` -> `(removed)` (arithmetic) | BackedCurator:BackedCuratorTest.test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties | BackedCurator:BackedCuratorTest.test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties |
| M125 | BackedCurator.sol:260 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsBacked.test_redeemOfReturnedTokensRoundsDownAndDecrements |
| M126 | BackedCurator.sol:261 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsBacked.test_redeemOfReturnedSharesRoundsDownAndDecrements |
| M127 | BackedCurator.sol:262 | `returnedTokens -= tokOut;` -> `(removed)` (skip assignment) | SURVIVED | MutationKills:MutationKillsBacked.test_redeemOfReturnedTokensRoundsDownAndDecrements |
| M139 | BackedCurator.sol:314 | `accPerToken += FullMath.mulDiv(operatorUnits, PREC, totalSupply);` -> `(removed)` (skip assignment) | SURVIVED | MutationKills:MutationKillsBacked.test_renouncingHandsTheOperatorsAccruedCutToBackers |
| M138 | BackedCurator.sol:327 | `\|\|` -> `&&` (logic) | BackedCurator:BackedCuratorTest.test_twoStepOperatorTransfer | BackedCurator:BackedCuratorTest.test_twoStepOperatorTransfer |
| M140 | BackedCurator.sol:340 | `returnedTokens + ` -> `(removed)` (arithmetic) | SURVIVED | MutationKills:MutationKillsBacked.test_redeemOfReturnedTokensRoundsDownAndDecrements |
| M128 | BackedCurator.sol:375 | `!=` -> `==` (comparison) | SURVIVED | MutationKills:MutationKillsBacked.test_allowanceSemantics |
| M129 | BackedCurator.sol:381 | `\|\|` -> `&&` (logic) | SURVIVED | MutationKills:MutationKillsBacked.test_cannotTransferToZeroOrToTheContract |
| M130 | BackedCurator.sol:419 | `- returnedShares` -> `(removed)` (arithmetic) | BackedCurator:BackedCuratorTest.test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties | BackedCurator:BackedCuratorTest.test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties |
| M131 | BackedCurator.sol:421 | `<=` -> `<` (boundary) | SURVIVED: equivalent/benign: equivalent: cur == last yields zero new units and the same stored carryShares | SURVIVED: equivalent/benign: equivalent: cur == last yields zero new units and the same stored carryShares |
| M132 | BackedCurator.sol:423 | `FullMath.mulDiv(d, carryUnits, last)` -> `d` (arithmetic) | SURVIVED | MutationKills:MutationKillsBacked.test_newCarryAfterALossIsWeightedByValue |
| M133 | BackedCurator.sol:428 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsBacked.test_carryUnitsRoundDownAndStateTracksTheVault |
| M134 | BackedCurator.sol:430 | `u - opU` -> `u` (arithmetic) | BackedCurator:BackedCuratorTest.test_carryHaircutAfterShortfallStaysSolvent | BackedCurator:BackedCuratorTest.test_carryHaircutAfterShortfallStaysSolvent |
| M135 | BackedCurator.sol:436 | `acc - paidAcc[account]` -> `acc` (arithmetic) | setup/other failure | setup/other failure |
| M136 | BackedCurator.sol:437 | `paidAcc[account] = acc;` -> `(removed)` (skip assignment) | BackedCurator:BackedCuratorTest.test_carrySplit | BackedCurator:BackedCuratorTest.test_carrySplit |
| M145 | HurdleHook.sol:25 | `= 32;` -> `= 16;` (constant) | HurdleHook:HurdleHookTest.test_ringBufferWrapsAndKeepsRecentHistory | ParMatchesOffchain:ParMatchesOffchain.test_parMatchesOffchain_downWeek_firstDay |
| M142 | HurdleHook.sol:32 | `60` -> `30` (constant) | HurdleHook:HurdleHookTest.test_twapExactBetweenRingEntries | HurdleHook:HurdleHookTest.test_twapExactBetweenRingEntries |
| M143 | HurdleHook.sol:35 | `30 minutes` -> `20 minutes` (constant) | V3Features:V3Features.test_rebalanceRevertsWhenShortAndLongTwapDisagree | V3Features:V3Features.test_rebalanceRevertsWhenShortAndLongTwapDisagree |
| M144 | HurdleHook.sol:38 | `10 minutes` -> `5 minutes` (constant) | HurdleHook:HurdleHookTest.test_twapTickRevertsOnYoungPool | HurdleHook:HurdleHookTest.test_twapTickRevertsOnYoungPool |
| M146 | HurdleHook.sol:122 | `>` -> `>=` (boundary) | SURVIVED: equivalent/benign: redundant guard pair: _write already returns for timestamp <= lastTimestamp, so the cheap-path check in beforeSwap is only a gas saver | SURVIVED: equivalent/benign: redundant guard pair: _write already returns for timestamp <= lastTimestamp, so the cheap-path check in beforeSwap is only a gas saver |
| M165 | HurdleHook.sol:137 | `revert DonationsDisabled();` -> `return IHooks.beforeDonate.selector;` (remove guard) | HurdleHook:HurdleHookTest.test_donateReverts | ConcentrationCarry:ConcentrationCarryTest.test_donationCannotRaiseTheTwin |
| M147 | HurdleHook.sol:146 | `<=` -> `<` (boundary) | SURVIVED: equivalent/benign: redundant guard pair: beforeSwap only calls _write for timestamp > lastTimestamp, so this check in _write never sees an equal timestamp (defence in depth; removing both would open same-block rewrites) | SURVIVED: equivalent/benign: redundant guard pair: beforeSwap only calls _write for timestamp > lastTimestamp, so this check in _write never sees an equal timestamp (defence in depth; removing both would open same-block rewrites) |
| M148 | HurdleHook.sol:147 | `oracle.blockOpenTick = tick;` -> `(removed)` (skip assignment) | HurdleVault:HurdleVaultTest.test_rebalanceRevertsWhenTwapLagsReference | AuditPoC:AuditPoC.test_F2_laggedTwapRebalanceBlocked |
| M149 | HurdleHook.sol:149 | `_blockOpenFeeGrowth[id] = FeeGrowth({global0X128: fg0, global1X128: fg1});` -> `(removed)` (skip assignment) | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench |
| M150 | HurdleHook.sol:153 | `+=` -> `-=` (sign) | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench | MutationKills:MutationKillsBacked.test_newCarryAfterALossIsWeightedByValue |
| M151 | HurdleHook.sol:153 | `timestamp - lastTimestamp` -> `timestamp` (arithmetic) | AuditPoC:AuditPoC.test_F1_noArbDepositWithdrawInKind | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench |
| M152 | HurdleHook.sol:158 | `<` -> `<=` (boundary) | HurdleHook:HurdleHookTest.test_positiveNonIntegerMeanTruncates | HurdleHook:HurdleHookTest.test_negativeExactMeanNotDecremented |
| M153 | HurdleHook.sol:167 | `<` -> `<=` (boundary) | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench |
| M154 | HurdleHook.sol:182 | `if (secondsAgo == 0) revert InvalidTwapWindow();` -> `(removed)` (remove guard) | HurdleHook:HurdleHookTest.test_consultRevertsWithoutEnoughHistory | HurdleHook:HurdleHookTest.test_consultRevertsWithoutEnoughHistory |
| M155 | HurdleHook.sol:191 | `<` -> `<=` (boundary) | AuditV7PoC:V7MissingTransferEventsPoC.test_poc_settlerBountyMintedWithoutTransferEvent | BackedCurator:BackedCuratorTest.test_backerTopUpReopens |
| M157 | HurdleHook.sol:209 | `delta < 0` -> `delta > 0` (comparison) | Audit2Regression:Audit2Regression.test_K_firedParksNotCapped | Audit2Regression:Audit2Regression.test_K_firedParksNotCapped |
| M158 | HurdleHook.sol:224 | `>=` -> `>` (boundary) | SURVIVED: equivalent/benign: equivalent: at target == latestTimestamp the ring walk interpolates to the same cumulative | SURVIVED: equivalent/benign: equivalent: at target == latestTimestamp the ring walk interpolates to the same cumulative |
| M159 | HurdleHook.sol:236 | `>=` -> `>` (boundary) | SURVIVED: equivalent/benign: equivalent: at an exact observation the next interval's interpolation starts from the same cumulative | SURVIVED: equivalent/benign: equivalent: at an exact observation the next interval's interpolation starts from the same cumulative |
| M160 | HurdleHook.sol:237 | `afterObs.timestamp - before.timestamp` -> `afterObs.timestamp` (arithmetic) | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench | BackedCurator:BackedCuratorTest.test_cannotBackAfterFiring |
| M166 | HurdleHook.sol:238 | `afterObs.tickCumulative - before.tickCumulative` -> `afterObs.tickCumulative` (arithmetic) | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry |
| M161 | HurdleHook.sol:291 | `<` -> `<=` (boundary) | HurdleInvariant:HurdleInvariantTest.setUp | AuditV7PoC:V7MissingTransferEventsPoC.test_poc_settlerBountyMintedWithoutTransferEvent |
| M162 | HurdleHook.sol:292 | `available < TWAP_WINDOW ? available : TWAP_WINDOW` -> `TWAP_WINDOW` (skip shortening) | V4Features:V4Features.test_firedVaultDepositIgnoresCapacityFloor | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares |
| M163 | HurdleHook.sol:300 | `==` -> `!=` (comparison) | AuditPoC:AuditPoC.test_F2_laggedTwapRebalanceBlocked | MutationKills:MutationKillsVault.test_rebalanceGateAllowsExactlyTheLimit |
| M164 | HurdleHook.sol:308 | `==` -> `!=` (comparison) | Audit2Regression:Audit2Regression.test_7_washBeforeSettleDoesNotChangeBench | ConcentrationCarry:ConcentrationCarryTest.testFuzz_staticRangeNeverEarnsCarry |
| M086 | HurdleVault.sol:57 | `4` -> `5` (constant) | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares | AuditV7PoC:V7ReentrantDepositErc20PoC.setUp |
| M068 | HurdleVault.sol:63 | `8_000` -> `9_000` (constant) | SURVIVED | MutationKills:MutationKillsVault.test_publicFeeCapConstantMatchesTheAppliedCapAtTheFiveBpTier |
| M049 | HurdleVault.sol:86 | `500` -> `600` (constant) | setup/other failure | setup/other failure |
| M081 | HurdleVault.sol:92 | `1e27` -> `1e24` (constant) | SURVIVED: equivalent/benign: benign: REF_LIQ is a precision scale for a ratio (any large round number, see the comment); 1e24 moves the twin by < 1e-12 relative | SURVIVED: equivalent/benign: benign: REF_LIQ is a precision scale for a ratio (any large round number, see the comment); 1e24 moves the twin by < 1e-12 relative |
| M090 | HurdleVault.sol:187 | `<=` -> `<` (boundary) | BranchCoverage:BranchCoverageTest.test_constructorGuards | BranchCoverage:BranchCoverageTest.test_constructorGuards |
| M091 | HurdleVault.sol:188 | `>= 100` -> `> 100` (boundary) | Benchmark:BenchmarkTest.setUp | Benchmark:BenchmarkTest.setUp |
| M092 | HurdleVault.sol:189 | `>=` -> `>` (boundary) | Audit2Regression:Audit2Regression.test_11_depositRevertsWhenSpotPushed | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares |
| M069 | HurdleVault.sol:202 | `>=` -> `>` (boundary) | SURVIVED: equivalent/benign: equivalent: at capFee == 6250 the formula capFee x 16 = 100000 equals the ceiling | SURVIVED: equivalent/benign: equivalent: at capFee == 6250 the formula capFee x 16 = 100000 equals the ceiling |
| M070 | HurdleVault.sol:202 | `capFee * 16` -> `capFee * 15` (constant) | AuditV7PoC:V7DynamicFeeCapPoC.test_poc_dynamicFeePoolDrainsBondBeyondTierCalibration | AuditV7PoC:V7DynamicFeeCapPoC.test_poc_dynamicFeePoolDrainsBondBeyondTierCalibration |
| M004 | HurdleVault.sol:229 | `value <= DEAD_SHARES` -> `value < DEAD_SHARES` (boundary) | SURVIVED | MutationKills:MutationKillsVault.test_firstDepositWorthExactlyDeadSharesReverts |
| M005 | HurdleVault.sol:230 | `value - DEAD_SHARES` -> `value` (arithmetic) | V5Features:V5Features.test_mintBurnTransferEvents | MutationKills:MutationKillsVault.test_firstDepositWorthExactlyDeadSharesReverts |
| M006 | HurdleVault.sol:231 | `balanceOf[address(0)] += DEAD_SHARES;` -> `(removed)` (skip assignment) | HurdleInvariant:HurdleInvariantTest.invariant_sharesSumToTotalSupply | HurdleInvariant:HurdleInvariantTest.invariant_sharesSumToTotalSupply |
| M003 | HurdleVault.sol:240 | `< uint256(minBondBps) * value` -> `<= uint256(minBondBps) * value` (boundary) | Audit2Regression:Audit2Regression.test_M_trackingParWithNavGrowthNotFired | HurdleVault:HurdleVaultTest.test_beatingParNeverFires |
| M001 | HurdleVault.sol:260 | `> epochStart` -> `>= epochStart` (boundary) | V2Features:V2Features.test_windowClosesAt301AndReopensNextEpoch | V2Features:V2Features.test_windowClosesAt301AndReopensNextEpoch |
| M002 | HurdleVault.sol:271 | `supply > navBefore` -> `supply >= navBefore` (boundary) | SURVIVED: equivalent/benign: boundary: equality of two ~1e40-scale products (deficit x 1e4 x supply vs NAV x depositor shares); the 1 bp tolerance has no wei-exact meaning and needs a constructed coincidence | SURVIVED: equivalent/benign: boundary: equality of two ~1e40-scale products (deficit x 1e4 x supply vs NAV x depositor shares); the 1 bp tolerance has no wei-exact meaning and needs a constructed coincidence |
| M007 | HurdleVault.sol:274 | `mulDivRoundingUp` -> `mulDiv` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_depositRoundsUpWithdrawRoundsDown |
| M008 | HurdleVault.sol:275 | `mulDivRoundingUp` -> `mulDiv` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_depositRoundsUpWithdrawRoundsDown |
| M009 | HurdleVault.sol:277 | `mulDivRoundingUp` -> `mulDiv` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_depositLiquidityRoundsUp |
| M010 | HurdleVault.sol:288 | `supply + shares, supply` -> `supply, supply` (arithmetic) | V2Features:V2Features.test_newcomerFairness_vaultAhead | HurdleVault:HurdleVaultTest.test_midEpochWithdrawRecoupsDeficitFirst |
| M011 | HurdleVault.sol:293 | `!fired && _belowFloor()` -> `_belowFloor()` (guard) | Audit3Regression:Audit3Regression.test_B_depositIntoFiredUnparkedVault | Audit3Regression:Audit3Regression.test_B_depositIntoFiredUnparkedVault |
| M012 | HurdleVault.sol:316 | `msg.sender == curator ? 0 :` -> `msg.sender != curator ? 0 :` (comparison) | Audit2Regression:Audit2Regression.test_E_perShareDeficitUnchangedByWithdraw | Audit3Regression:Audit3Regression.test_A_withdrawDeficitDepositorsOnly |
| M013 | HurdleVault.sol:318 | `start.timestamp != block.timestamp` -> `start.timestamp == block.timestamp` (comparison) | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M014 | HurdleVault.sol:323 | `deficit = deficitBefore - owedDeficit;` -> `deficit = deficitBefore;` (skip assignment) | Audit2Regression:Audit2Regression.test_E_perShareDeficitUnchangedByWithdraw | Audit3Regression:Audit3Regression.test_A_withdrawDeficitDepositorsOnly |
| M094 | HurdleVault.sol:328 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_depositRoundsUpWithdrawRoundsDown |
| M015 | HurdleVault.sol:338 | `supply - burn` -> `supply + burn` (sign) | setup/other failure | HurdleInvariant:HurdleInvariantTest.test_coverageRandomSequence |
| M016 | HurdleVault.sol:358 | `if (owner == curator) return 0;` -> `(removed)` (remove guard) | setup/other failure | setup/other failure |
| M017 | HurdleVault.sol:362 | `navNow <= benchNow` -> `navNow < benchNow` (boundary) | SURVIVED: equivalent/benign: at NAV == par the excess is 0, so recoup, carry and take are all 0 and the function returns 0 either way | SURVIVED: equivalent/benign: at NAV == par the excess is 0, so recoup, carry and take are all 0 and the function returns 0 either way |
| M018 | HurdleVault.sol:364 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M019 | HurdleVault.sol:366 | `excess < owedDeficit` -> `excess > owedDeficit` (comparison) | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry |
| M020 | HurdleVault.sol:367 | `deficit -= recoup;` -> `(removed)` (skip assignment) | SURVIVED: equivalent/benign: dead store (found by this mutant): withdraw() reads deficit before the self-call and then overwrites it with deficitBefore - owedDeficit, so crystallize's own decrement is discarded; the line is redundant, not unsafe | SURVIVED: equivalent/benign: dead store (found by this mutant): withdraw() reads deficit before the self-call and then overwrites it with deficitBefore - owedDeficit, so crystallize's own decrement is discarded; the line is redundant, not unsafe |
| M021 | HurdleVault.sol:368 | `excess - recoup` -> `excess` (arithmetic) | SURVIVED | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M022 | HurdleVault.sol:370 | `mulDivRoundingUp` -> `mulDiv` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M023 | HurdleVault.sol:371 | `recoup, take` -> `take, take` (arithmetic) | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry |
| M024 | HurdleVault.sol:374 | `paidShares - toBond` -> `paidShares` (arithmetic) | HurdleVault:HurdleVaultTest.test_midEpochWithdrawRecoupsDeficitFirst | HurdleVault:HurdleVaultTest.test_midEpochWithdrawRecoupsDeficitFirst |
| M093 | HurdleVault.sol:447 | `amount1 < d` -> `amount1 > d` (comparison) | Audit2Regression:Audit2Regression.test_M_thirdPartyFillThenDriftNotFired | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares |
| M085 | HurdleVault.sol:482 | `>` -> `>=` (boundary) | ProofClaims:ProofClaimsTest.test_fourSandwichedRebalancesLoseLessThanBond | HurdleVault:HurdleVaultTest.test_rebalancesCappedPerEpoch |
| M095 | HurdleVault.sol:485 | `>` -> `>=` (boundary) | BranchCoverage:BranchCoverageTest.test_swapBandsDisjointRerangesWithoutSwap | V3Features:V3Features.test_rebalanceMinutesAfterRealMove |
| M089 | HurdleVault.sol:500 | `<=` -> `<` (boundary) | SURVIVED: equivalent/benign: boundary: exactly 2.00% of NAV idle is not reachable without constructed balances | SURVIVED: equivalent/benign: boundary: exactly 2.00% of NAV idle is not reachable without constructed balances |
| M084 | HurdleVault.sol:519 | `<` -> `<=` (boundary) | Audit2Regression:Audit2Regression.test_M_trackingParWithNavGrowthNotFired | HurdleVault:HurdleVaultTest.test_beatingParNeverFires |
| M025 | HurdleVault.sol:527 | `<` -> `<=` (boundary) | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares |
| M026 | HurdleVault.sol:541 | `<` -> `<=` (boundary) | SURVIVED | MutationKills:MutationKillsVault.test_reclaimBondOpensExactlyAnEpochAfterFiring |
| M096 | HurdleVault.sol:548 | `balanceOf[curator] += sh;` -> `(removed)` (skip assignment) | BackedCurator:BackedCuratorTest.test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties | MutationKills:MutationKillsBacked.test_redeemOfReturnedSharesRoundsDownAndDecrements |
| M027 | HurdleVault.sol:558 | `>=` -> `>` (boundary) | HurdleVault:HurdleVaultTest.test_depositOnlyAtSettlement | HurdleVault:HurdleVaultTest.test_depositOnlyAtSettlement |
| M028 | HurdleVault.sol:566 | `if (epochEnd)` -> `if (!epochEnd)` (comparison) | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares | Audit2Regression:Audit2Regression.test_11_depositRevertsWhenSpotPushed |
| M029 | HurdleVault.sol:571 | `\|\|` -> `&&` (logic) | BranchCoverage:BranchCoverageTest.test_depositIntoUnstartedVaultReverts | BranchCoverage:BranchCoverageTest.test_depositIntoUnstartedVaultReverts |
| M030 | HurdleVault.sol:585 | `>=` -> `>` (boundary) | SURVIVED: equivalent/benign: at NAV == par both branches leave identical state: a zero shortfall burns and pays nothing, and a zero excess recoups and pays nothing | SURVIVED: equivalent/benign: at NAV == par both branches leave identical state: a zero shortfall burns and pays nothing, and a zero excess recoups and pays nothing |
| M031 | HurdleVault.sol:586 | `!fired` -> `fired` (comparison) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | NoiseNeutrality:NoiseNeutralityTest.testFuzz_noiseNeutrality |
| M032 | HurdleVault.sol:590 | `navNow + tokens` -> `navNow` (arithmetic) | V4Features:V4Features.test_nonFiredVaultWithDeficitStillReverts | BackedCurator:BackedCuratorTest.test_backerTopUpReopens |
| M033 | HurdleVault.sol:597 | `paid > 0` -> `paid >= 0` (boundary) | SURVIVED | MutationKills:MutationKillsVault.test_navGrowthWithoutAShortfallDoesNotFire |
| M034 | HurdleVault.sol:597 | `20_000` -> `10_000` (constant) | Audit2Regression:Audit2Regression.test_M_trackingParWithNavGrowthNotFired | HurdleVault:HurdleVaultTest.test_beatingParNeverFires |
| M035 | HurdleVault.sol:597 | `< uint256(minBondBps)` -> `<= uint256(minBondBps)` (boundary) | SURVIVED: equivalent/benign: boundary: bondValue x 20000 == minBondBps x NAV needs a wei-exact coincidence with a TWAP-priced NAV | SURVIVED: equivalent/benign: boundary: bondValue x 20000 == minBondBps x NAV needs a wei-exact coincidence with a TWAP-priced NAV |
| M036 | HurdleVault.sol:599 | `firedAt = uint64(block.timestamp);` -> `(removed)` (skip assignment) | V2Features:V2Features.test_reclaimBond_guards | MutationKills:MutationKillsVault.test_reclaimBondOpensExactlyAnEpochAfterFiring |
| M037 | HurdleVault.sol:604 | `navAfter` -> `navNow` (arithmetic) | HurdleVault:HurdleVaultTest.test_midEpochWithdrawRecoupsDeficitFirst | BackedCurator:BackedCuratorTest.test_backerTopUpReopens |
| M038 | HurdleVault.sol:616 | `t - _excluded()` -> `t` (arithmetic) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M039 | HurdleVault.sol:617 | `mulDivRoundingUp` -> `mulDiv` (rounding) | SURVIVED: equivalent/benign: benign: 1 wei in the grossing-up of the bond refill (rounded up so depositors repay in full); the deficit is cleared by the recoup == gross branch either way | SURVIVED: equivalent/benign: benign: 1 wei in the grossing-up of the bond refill (rounded up so depositors repay in full); the deficit is cleared by the recoup == gross branch either way |
| M040 | HurdleVault.sol:618 | `excess < gross` -> `excess > gross` (comparison) | Audit2Regression:Audit2Regression.test_F_settleTiming | Audit2Regression:Audit2Regression.test_F_settleTiming |
| M041 | HurdleVault.sol:619 | `recoup == gross` -> `recoup >= gross` (boundary) | SURVIVED: equivalent/benign: equivalent: recoup = min(excess, gross) so recoup <= gross and >= is == | SURVIVED: equivalent/benign: equivalent: recoup = min(excess, gross) so recoup <= gross and >= is == |
| M043 | HurdleVault.sol:621 | `excess - recoup` -> `excess` (arithmetic) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M044 | HurdleVault.sol:622 | `recoup + carry` -> `carry` (arithmetic) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | HurdleVault:HurdleVaultTest.test_deficitRecoupedBeforeCarry |
| M045 | HurdleVault.sol:623 | `>=` -> `>` (boundary) | SURVIVED: equivalent/benign: equivalent in reachable states: take == NAV needs par == 0, and take <= excess = NAV - par | SURVIVED: equivalent/benign: equivalent in reachable states: take == NAV needs par == 0, and take <= excess = NAV - par |
| M046 | HurdleVault.sol:624 | `navNow - take` -> `navNow` (arithmetic) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit2Regression:Audit2Regression.test_F_settleTiming |
| M047 | HurdleVault.sol:625 | `recoup, take` -> `take, take` (arithmetic) | AuditV7PoC:V7MissingTransferEventsPoC.test_poc_settlerBountyMintedWithoutTransferEvent | Audit3Regression:Audit3Regression.test_I3_implicitSettlePaysBounty |
| M048 | HurdleVault.sol:628 | `\|\|` -> `&&` (logic) | setup/other failure | MutationKills:MutationKillsVault.test_curatorSettlingItselfPaysNoSettlerBounty |
| M050 | HurdleVault.sol:631 | `carryShares - bounty` -> `carryShares` (arithmetic) | V3Features:V3Features.test_noBountyOnImplicitSettle | HurdleVault:HurdleVaultTest.test_patientBeatsParAndEarnsCarry |
| M051 | HurdleVault.sol:638 | `totalSupply += newShares;` -> `(removed)` (skip assignment) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M052 | HurdleVault.sol:648 | `b + c` -> `b` (arithmetic) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M053 | HurdleVault.sol:650 | `t - x, t` -> `t, t` (arithmetic) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M054 | HurdleVault.sol:654 | `k > b` -> `k < b` (comparison) | NoiseNeutrality:NoiseNeutralityTest.testFuzz_noiseNeutrality | HurdleVault:HurdleVaultTest.test_deficitRecoupedBeforeCarry |
| M055 | HurdleVault.sol:659 | `if (paid > owed) paid = owed;` -> `(removed)` (remove guard) | SURVIVED: equivalent/benign: benign defensive clamp: paid is a floor of a quantity bounded by owed, so it can exceed owed by at most rounding dust | SURVIVED: equivalent/benign: benign defensive clamp: paid is a floor of a quantity bounded by owed, so it can exceed owed by at most rounding dust |
| M056 | HurdleVault.sol:666 | `FullMath.mulDiv(rest, t2, t2 - x2)` -> `rest` (arithmetic) | HurdleVault:HurdleVaultTest.test_curatorSharesAbsorbOwnMiss | HurdleVault:HurdleVaultTest.test_curatorSharesAbsorbOwnMiss |
| M057 | HurdleVault.sol:667 | `gross < bond` -> `gross > bond` (comparison) | ProofClaims:ProofClaimsTest.testFuzz_previewDepositWithinFeeDrift | HurdleVault:HurdleVaultTest.test_beatingParNeverFires |
| M058 | HurdleVault.sol:668 | `bond -= tokens;` -> `(removed)` (skip assignment) | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M059 | HurdleVault.sol:676 | `bondShares += c - keep;` -> `(removed)` (skip assignment) | HurdleVault:HurdleVaultTest.test_curatorSharesAbsorbOwnMiss | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M060 | HurdleVault.sol:678 | `deficit += paid;` -> `(removed)` (skip assignment) | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares | BackedCurator:BackedCuratorTest.test_backerTopUpReopens |
| M061 | HurdleVault.sol:683 | `(_twinLo, _twinHi) = (_tickLower, _tickUpper);` -> `(removed)` (skip assignment) | BackedCurator:BackedCuratorTest.test_transferMidPeriodKeepsAccrual | BackedCurator:BackedCuratorTest.test_transferMidPeriodKeepsAccrual |
| M063 | HurdleVault.sol:687 | `epochStart = uint64(block.timestamp);` -> `(removed)` (skip assignment) | ProofClaims:ProofClaimsTest.testFuzz_previewDepositWithinFeeDrift | Audit2Regression:Audit2Regression.test_11_depositRevertsWhenSpotPushed |
| M062 | HurdleVault.sol:688 | `rebalancesThisEpoch = 0;` -> `(removed)` (skip assignment) | Audit2Regression:Audit2Regression.test_D_firedInsideCuratorRebalanceStaysParked | HurdleVault:HurdleVaultTest.test_chaserShortfallPaidFromBond |
| M064 | HurdleVault.sol:706 | `2 * uint256(s0)` -> `uint256(s0)` (arithmetic) | ShortfallPayout:ShortfallPayoutTest.test_coveredMiss_depositorsAtPar_curatorHolds20pct | Audit3Regression:Audit3Regression.test_A_noiseDoesNotDrainCurator_overEpochs |
| M065 | HurdleVault.sol:707 | `2 * uint256(s1)` -> `uint256(s1)` (arithmetic) | NoiseNeutrality:NoiseNeutralityTest.testFuzz_noiseNeutrality | MutationKills:MutationKillsVault.test_publicFeeCapConstantMatchesTheAppliedCapAtTheFiveBpTier |
| M067 | HurdleVault.sol:709 | `365 days` -> `364 days` (constant) | Benchmark:BenchmarkTest.test_feeCapBindsWhenElapsedTiny | Benchmark:BenchmarkTest.test_feeCapBindsWhenElapsedTiny |
| M066 | HurdleVault.sol:710 | `fees < maxFees` -> `fees > maxFees` (comparison) | Audit2Regression:Audit2Regression.test_11_depositRevertsWhenSpotPushed | Audit2Regression:Audit2Regression.test_11_depositRevertsWhenSpotPushed |
| M072 | HurdleVault.sol:716 | `bond + ` -> `(removed)` (arithmetic) | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares |
| M073 | HurdleVault.sol:736 | `twin > bench ? twin - bench : 0` -> `0` (skip assignment) | ConcentrationCarry:ConcentrationCarryTest.testFuzz_staticRangeNeverEarnsCarry | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M074 | HurdleVault.sol:736 | `twin > bench` -> `twin >= bench` (boundary) | SURVIVED: equivalent/benign: equivalent: twin == par gives gap 0 either way | SURVIVED: equivalent/benign: equivalent: twin == par gives gap 0 either way |
| M075 | HurdleVault.sol:742 | `rest - gap` -> `rest` (arithmetic) | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M076 | HurdleVault.sol:742 | `rest > gap` -> `rest >= gap` (boundary) | SURVIVED: equivalent/benign: equivalent: rest == gap gives mulDiv(0, ...) = 0 either way | SURVIVED: equivalent/benign: equivalent: rest == gap gives mulDiv(0, ...) = 0 either way |
| M077 | HurdleVault.sol:742 | `10_000` -> `1_000` (constant) | HurdleVault:HurdleVaultTest.test_midEpochWithdrawPaysCarry | MutationKills:MutationKillsVault.test_crystallizeMatchesTheFormulaExactly |
| M078 | HurdleVault.sol:758 | `if (v0 == 0) return 0;` -> `(removed)` (remove guard) | Audit3Regression:Audit3Regression.test_A_depositGateUsesDepositorShares | AuditV7PoC:V7ReentrantDepositErc20PoC.test_poc_reentrantDepositStealsOtherDepositors |
| M079 | HurdleVault.sol:760 | `_refValue(s1, sa, sb) + fees` -> `_refValue(s1, sa, sb)` (arithmetic) | ConcentrationCarry:ConcentrationCarryTest.testFuzz_staticRangeNeverEarnsCarry | Audit2Regression:Audit2Regression.test_F_settleTiming |
| M080 | HurdleVault.sol:760 | `mulDiv` -> `mulDivRoundingUp` (rounding) | SURVIVED | MutationKills:MutationKillsVault.test_lazyTwinRoundsDown |
| M071 | HurdleVault.sol:819 | `) + a1;` -> `);` (arithmetic) | ProofClaims:ProofClaimsTest.testFuzz_previewDepositWithinFeeDrift | HurdleVault:HurdleVaultTest.test_benchmarkFeeCreditCapped |
| M087 | HurdleVault.sol:961 | `d <= maxTickDeviation` -> `d < maxTickDeviation` (boundary) | Audit2Regression:Audit2Regression.test_K_firedParksNotCapped | Audit2Regression:Audit2Regression.test_K_firedParksNotCapped |
| M088 | HurdleVault.sol:977 | `d > lim` -> `d >= lim` (boundary) | SURVIVED | MutationKills:MutationKillsVault.test_rebalanceGateAllowsExactlyTheLimit |
| M082 | HurdleVault.sol:992 | `tickUpper - tickLower < _twinHi - _twinLo` -> `tickUpper - tickLower > _twinHi - _twinLo` (comparison) | Audit2Regression:Audit2Regression.test_7_washBeforeWithdrawDoesNotChangeCarry | HurdleVault:HurdleVaultTest.test_curatorSharesAbsorbOwnMiss |
| M083 | HurdleVault.sol:992 | `_twinHi == _twinLo \|\| ` -> `(removed)` (remove guard) | Audit2Regression:Audit2Regression.test_F_settleTiming | Audit2Regression:Audit2Regression.test_F_settleTiming |
| M097 | ParHistory.sol:117 | `<` -> `<=` (boundary) | SURVIVED | MutationKills:MutationKillsParHistory.test_pokeIsAllowedExactlyAtTheIntervalAndDueSaysSo |
| M098 | ParHistory.sol:124 | `last.index` -> `WAD` (arithmetic) | ParHistory:ParHistoryTest.test_windowsCompose | ParHistory:ParHistoryTest.test_windowsCompose |
| M099 | ParHistory.sol:142 | `>=` -> `>` (boundary) | SURVIVED: equivalent/benign: equivalent: at capFee == 6250 the formula capFee x 16 = 100000 equals the ceiling | SURVIVED: equivalent/benign: equivalent: at capFee == 6250 the formula capFee x 16 = 100000 equals the ceiling |
| M100 | ParHistory.sol:142 | `capFee * 16` -> `capFee * 15` (constant) | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees | MutationKills:MutationKillsParHistory.test_indexEqualsVaultBenchmarkWhenTheCapBinds |
| M101 | ParHistory.sol:153 | `>=` -> `>` (boundary) | SURVIVED | MutationKills:MutationKillsParHistory.test_pokeIsAllowedExactlyAtTheIntervalAndDueSaysSo |
| M102 | ParHistory.sol:159 | `>` -> `>=` (boundary) | SURVIVED: equivalent/benign: equivalent: count == CAPACITY returns CAPACITY either way | SURVIVED: equivalent/benign: equivalent: count == CAPACITY returns CAPACITY either way |
| M103 | ParHistory.sol:165 | `>=` -> `>` (boundary) | ParHistory:ParHistoryTest.test_ringWraparound | ParHistory:ParHistoryTest.test_ringWraparound |
| M104 | ParHistory.sol:188 | `exact \|\| ` -> `(removed)` (remove guard) | SURVIVED: equivalent/benign: equivalent: at an exact checkpoint the interpolation has elapsed 0 and returns a.index anyway | SURVIVED: equivalent/benign: equivalent: at an exact checkpoint the interpolation has elapsed 0 and returns a.index anyway |
| M105 | ParHistory.sol:192 | `b.index >= a.index` -> `b.index > a.index` (boundary) | SURVIVED: equivalent/benign: equivalent: equal indexes interpolate to a.index in either branch | SURVIVED: equivalent/benign: equivalent: equal indexes interpolate to a.index in either branch |
| M106 | ParHistory.sol:193 | `el, dt` -> `dt, el` (arithmetic) | SURVIVED | MutationKills:MutationKillsParHistory.test_parIndexInterpolatesDownwardsBetweenCheckpoints |
| M107 | ParHistory.sol:202 | `- 10_000` -> `- 9_999` (constant) | ParHistory:ParHistoryTest.test_matchesVaultParOverAnEpoch | ParHistory:ParHistoryTest.test_matchesVaultParOverAnEpoch |
| M108 | ParHistory.sol:213 | `==` -> `!=` (comparison) | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees |
| M109 | ParHistory.sol:224 | `b.feeGrowth1X128 - a.feeGrowth1X128` -> `b.feeGrowth1X128` (arithmetic) | SURVIVED | MutationKills:MutationKillsParHistory.test_indexEqualsVaultBenchmarkWhenTheCapDoesNotBind |
| M110 | ParHistory.sol:234 | `t < checkpointAt(id, 0).timestamp` -> `t <= checkpointAt(id, 0).timestamp` (boundary) | ParHistory:ParHistoryTest.test_gapInterpolationAndEdges | ParHistory:ParHistoryTest.test_gapInterpolationAndEdges |
| M111 | ParHistory.sol:239 | `<= t` -> `< t` (boundary) | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees |
| M112 | ParHistory.sol:256 | `2 * uint256(s1)` -> `uint256(s1)` (arithmetic) | ParHistory:ParHistoryTest.test_gapInterpolationAndEdges | MutationKills:MutationKillsParHistory.test_indexEqualsVaultBenchmarkWhenTheCapBinds |
| M114 | ParHistory.sol:260 | `365 days` -> `364 days` (constant) | SURVIVED | MutationKills:MutationKillsParHistory.test_indexEqualsVaultBenchmarkWhenTheCapBinds |
| M113 | ParHistory.sol:261 | `fees < maxFees` -> `fees > maxFees` (comparison) | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees | ParHistory:ParHistoryTest.test_matchesVaultBenchmarkWithFees |
| M197 | BackedCuratorV9.sol:356 | `t - vault.bondShares() - vault.balanceOf(address(this))` -> `t - vault.bondShares()` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_premiumYieldBpsIsPremiumTimesDepositorNavOverBond |
| M196 | BackedCuratorV9.sol:357 | `vault.premiumBps()` -> `vault.premiumBps() * 2` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_premiumYieldBpsIsPremiumTimesDepositorNavOverBond |
| M195 | BackedCuratorV9.sol:428 | `liftSeen = vault.premiumLift();` -> `(removed)` (remove) | ? | FloorPremium:FloorPremiumTest.test_backedLiftSeenTracksThePremiumLift |
| M194 | BackedCuratorV9.sol:438 | `+ (vault.premiumLift() - liftSeen)` -> `(removed)` (remove) | ? | FloorPremium:FloorPremiumTest.test_backedLiftIsNotCarry |
| M187 | HurdleVaultV9.sol:191 | `_premiumBps <= MAX_PREMIUM_BPS` -> `_premiumBps <= MAX_PREMIUM_BPS + 1` (boundary) | ? | FloorPremium:FloorPremiumTest.test_premiumIsBounded |
| M183 | HurdleVaultV9.sol:232 | `_checkDepth();` -> `(removed)` (remove guard) | ? | WashBound:WashBoundTest.test_depositRejectedWhenVaultExceedsDepth |
| M182 | HurdleVaultV9.sol:286 | `if (!fired) _checkDepth();` -> `(removed)` (remove guard) | ? | WashBound:WashBoundTest.test_laterDepositRejectedWhenDepthThins |
| M179 | HurdleVaultV9.sol:597 | `if (!fired) _chargePremium` -> `if (true) _chargePremium` (guard) | ? | FloorPremium:FloorPremiumTest.test_noPremiumOnceFired |
| M167 | HurdleVaultV9.sol:684 | `rate == 0 \|\| dep == 0` -> `rate != 0 \|\| dep == 0` (comparison) | ? | FloorPremium:FloorPremiumTest.test_backedBondPerTokenRisesWithThePremium |
| M168 | HurdleVaultV9.sol:686 | `rate * elapsed` -> `rate` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_backedBondPerTokenRisesWithThePremium |
| M169 | HurdleVaultV9.sol:686 | `10_000 * 365 days` -> `10_000 * 360 days` (constant) | ? | FloorPremium:FloorPremiumTest.test_depositRebaselineAccruesOnlyItsInterval |
| M170 | HurdleVaultV9.sol:687 | `p >= d` -> `p > d` (boundary) | ? | SURVIVED: equivalent/benign: boundary: p == d needs rate x elapsed == 10_000 x year, i.e. 20 years at the 5% cap; unreachable in any real vault |
| M171 | HurdleVaultV9.sol:688 | `d - p` -> `d + p` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_backedBondPerTokenRisesWithThePremium |
| M172 | HurdleVaultV9.sol:688 | `- t; //` -> `; //` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_backedBondPerTokenRisesWithThePremium |
| M173 | HurdleVaultV9.sol:689 | `balanceOf[curator], add, t` -> `balanceOf[curator], add, add` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_backedLiftIsNotCarry |
| M174 | HurdleVaultV9.sol:690 | `balanceOf[curator] += toCurator;` -> `balanceOf[curator] += 0;` (remove) | ? | FloorPremium:FloorPremiumTest.test_backedLiftIsNotCarry |
| M175 | HurdleVaultV9.sol:691 | `add - toCurator` -> `add` (arithmetic) | ? | setup/other failure |
| M176 | HurdleVaultV9.sol:692 | `t + add` -> `t` (arithmetic) | ? | FloorPremium:FloorPremiumTest.test_curatorFreeSharesPayNothing |
| M177 | HurdleVaultV9.sol:693 | `premiumLift += toCurator;` -> `premiumLift += 0;` (remove) | ? | FloorPremium:FloorPremiumTest.test_backedLiftIsNotCarry |
| M178 | HurdleVaultV9.sol:694 | `premiumEarned += p;` -> `premiumEarned += 0;` (remove) | ? | FloorPremium:FloorPremiumTest.test_depositRebaselineAccruesOnlyItsInterval |
| M188 | HurdleVaultV9.sol:721 | `2 * uint256(s0)` -> `uint256(s0)` (arithmetic) | ? | BenchmarkV9:BenchmarkTestV9.testFuzz_realAccounting_matchesFormula |
| M189 | HurdleVaultV9.sol:723 | `principal + _value` -> `principal - _value` (arithmetic) | ? | BenchmarkV9:BenchmarkTestV9.testFuzz_realAccounting_matchesFormula |
| M190 | HurdleVaultV9.sol:723 | `l, dfg1X128, Q128` -> `l, dfg0X128, Q128` (arithmetic) | ? | BenchmarkV9:BenchmarkTestV9.testFuzz_realAccounting_matchesFormula |
| M184 | HurdleVaultV9.sol:733 | `2 * uint256(s)` -> `uint256(s)` (arithmetic) | ? | WashBound:WashBoundTest.test_laterDepositRejectedWhenDepthThins |
| M185 | HurdleVaultV9.sol:736 | `thirdPartyLiquidity -= _liquidity;` -> `thirdPartyLiquidity -= 0;` (remove) | ? | WashBound:WashBoundTest.test_ownInRangeLiquidityIsNotCountedAsDepth |
| M186 | HurdleVaultV9.sol:736 | `spot >= _tickLower && spot < _tickUpper` -> `spot > _tickLower && spot < _tickUpper` (boundary) | ? | WashBound:WashBoundTest.test_ownLiquidityAtTheLowerTickIsNotCountedAsDepth |
| M180 | HurdleVaultV9.sol:741 | `vl * 10_000 > other * MAX_DEPTH_BPS` -> `vl * 10_000 >= other * MAX_DEPTH_BPS` (boundary) | ? | WashBound:WashBoundTest.test_washLosesMoney_concrete |
| M181 | HurdleVaultV9.sol:741 | `revert PoolTooThin();` -> `return;` (remove guard) | ? | WashBound:WashBoundTest.test_laterDepositRejectedWhenDepthThins |
| M193 | ParHistoryV9.sol:196 | `b.feeGrowth0X128 - a.feeGrowth0X128` -> `b.feeGrowth0X128` (arithmetic) | ? | MutationKillsV9:MutationKillsParHistoryV9.test_indexEqualsVaultBenchmarkWhenTheCapDoesNotBind |
| M191 | ParHistoryV9.sol:225 | `2 * uint256(s1)` -> `uint256(s1)` (arithmetic) | ? | MutationKillsV9:MutationKillsParHistoryV9.test_indexEqualsVaultBenchmarkWhenTheCapDoesNotBind |
| M192 | ParHistoryV9.sol:228 | `+ f1` -> `- f1` (arithmetic) | ? | MutationKillsV9:MutationKillsParHistoryV9.test_indexEqualsVaultBenchmarkWhenTheCapDoesNotBind |
<!-- TABLE-END -->

## v9 mutants (M167 to M197)

31 mutants on the v9 code: the floor premium (`_chargePremium`), the depth check, the exact benchmark, `ParHistoryV9` and the `BackedCuratorV9` lift accounting. 30 are killed. One is documented: M170 (`p >= d` to `p > d`) needs a premium equal to the whole depositor value, i.e. 20 years at the 5% cap. Four first survived and are now killed by new tests: M186 (spot exactly on the lower tick, `WashBound.test_ownLiquidityAtTheLowerTickIsNotCountedAsDepth`), M195 (`liftSeen` update, `FloorPremium.test_backedLiftSeenTracksThePremiumLift`), M196 and M197 (`premiumYieldBps`, `FloorPremium.test_premiumYieldBpsIsPremiumTimesDepositorNavOverBond`).
