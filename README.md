# Hurdle

[![test](https://github.com/nice-bills/hurdle/actions/workflows/test.yml/badge.svg)](https://github.com/nice-bills/hurdle/actions/workflows/test.yml)

**Your LP curator beats doing nothing, or pays you the difference, and anyone can back the curators they believe in.**

A Uniswap v4 hook and vault for curated liquidity. UHI11 Hookathon, theme "Active Management and Curated Liquidity". Live on Unichain Sepolia (testnet). Try it: https://hurdle-app.onrender.com

**Demo video (4 min):** https://youtu.be/VmVYj77kBqo · **Slides:** [research/deck/hurdle-deck.pdf](research/deck/hurdle-deck.pdf)

## The problem

**66% of active LP capital on Uniswap v3 ETH/USDC ended below a passive full-range position** (2,151 positions, three 30-day windows). An LP (liquidity provider) who picks a range and a moment usually does worse than doing nothing, and a curated vault asks you to trust the curator's own track record. Study and caveats: [research/lp-vs-par.md](research/lp-vs-par.md).

## What Hurdle is

- **A par floor.** "Par" is what a passive full-range LP would have earned over the same time. The pool computes it in closed form from its own price and fee counters, with no external oracle: prices come from the hook's own time-weighted average, recorded before each swap. Every hourly shortfall against par is paid 100% from a bond the curator posts up front, up to the size of the bond. This is a bond-backed floor, not an unconditional guarantee.
- **A floor premium (v9, kept in v10).** Each vault sets a premium of 0 to 5% a year. Depositors pay it into the bond at every settlement, so backers earn a yield for carrying the risk. It is not paid back as a shortfall. At the 5% cap it does not cover an average curator's expected loss: break-even is 140 to 175% a year ([research/floor-premium.md](research/floor-premium.md)).
- **Carry only for skill.** The curator earns 20% carry (a performance fee) only on return above both par and what the vault's own range would have earned if left untouched. Leverage from a narrow range earns nothing. v10 changed one thing here: that untouched range is credited only the fees its range really earned, where v9 credited it as if always in range ([research/v10-design.md](research/v10-design.md)).
- **A market for curator skill.** Anyone can back a curator's bond and receive a transferable `hBACK` token. Backers earn a share of the carry and take shortfalls first. Good curators attract backing, which means a bigger bond and more capacity: reputation-weighted curation where top performers gain AUM (assets under management).

A curator whose bond runs out is fired on chain, and the vault parks passive in a full-range position.

## What is new

Compared with production vaults, from their docs and contract source. Full cell-by-cell sources: [research/alm-comparison.md](research/alm-comparison.md). "None found" means we looked and found nothing, not that it cannot exist.

| | Hurdle | Arrakis | Gamma | Charm | Bunni v2 |
|---|---|---|---|---|---|
| Benchmark | Par (passive full-range) and the vault's own untouched range | None found | None found | None found | None found |
| Fee basis | 20% carry only above both benchmarks | Share of gross fees collected, set by the manager up to 100% in V2 ([source](https://github.com/ArrakisFinance/v2-core/blob/main/contracts/abstract/ArrakisV2Storage.sol)) | 14-20% of fees earned ([source](https://docs.gamma.xyz/gamma/lp-vaults/faq/using_gamma)) | Manager and protocol fees on collected fees; protocol fee capped at 25% ([source](https://github.com/charmfinance/alpha-contracts-v2.1/blob/main/contracts/AlphaProVault.sol)) | No curator fee; the auction winner takes the swap fees and pays rent ([source](https://docs.bunni.xyz/docs/v2/concepts/amamm)) |
| Depositor compensation for underperformance | Shortfall vs par paid from the bond, hourly, up to the bond | None found | None found | None found | None found; the manager's deposit pays rent to LPs, not shortfalls ([source](https://github.com/Bunniapp/biddog/blob/main/README.md)) |
| Removing a bad manager | Automatic: fired on chain when the bond cannot pay | Vault owner swaps the manager ([source](https://github.com/ArrakisFinance/v2-core/blob/main/contracts/abstract/ArrakisV2Storage.sol)) | Owner decision; depositors exit ([source](https://github.com/GammaStrategies/hypervisor/blob/master/contracts/Hypervisor.sol)) | Governance or the vault manager decides; depositors exit ([source](https://github.com/charmfinance/alpha-contracts-v2.1/blob/main/contracts/AlphaProVault.sol)) | Automatic: a higher rent bid replaces the manager ([source](https://github.com/Bunniapp/biddog/blob/main/README.md)) |
| Third-party backing | Anyone can back a bond (`hBACK`) | None found | None found | None found | None found |
| Public benchmark oracle | `ParHistory`: any protocol can read or settle against par | None found | None found | None found | None found |

What they have that Hurdle does not: live mainnet deployments with real TVL, multi-chain support and audits (Arrakis, Gamma and Charm list several; Hurdle is unaudited testnet code). Bunni v2 is the closest in spirit on removal (its auction replaces managers automatically), but it was exploited for about $8.4M in September 2025 ([post-mortem](https://blog.bunni.xyz/posts/exploit-post-mortem/)). Arrakis Modular added a timelock on fee increases that Hurdle has no equivalent of.

## Evidence

![Backtest: depositors ending below par](research/trial-vs-bond/chart.png)

On the same 2,151 positions, a 30-minute pre-deposit trial does not predict later outperformance (passers beat par 45.9% of the time, failers 47.3%), so depositors who followed passers still ended below par 54.1% of the time. Under a 5% Hurdle bond that share falls to 4.3%. Method, intervals and the cases where a longer track record does help: [research/trial-vs-bond.md](research/trial-vs-bond.md).

- **Par is exact, and a forge test proves it.** On two real weeks of mainnet swaps replayed through the hook (166 hourly settlements each), onchain par matches an independent offchain reference (`data/par_reference.py`, which reads only the swap CSV) to within 0.001 bp at every settlement. The largest gap is 0.00055 bp. Pinned by `test/ParMatchesOffchain.t.sol`; `REPLAY=1 forge test` runs every settlement.
- **The tests catch planted bugs.** `script/mutation.sh run` plants 163 bugs in the money math: vault settlement, carry, recoup, bond and firing, plus ParHistory, BackedCurator and the hook oracle. 138 are caught. The other 25 cannot change behaviour, and each one is explained in [research/mutation.md](research/mutation.md). The 30 the suite first missed now have real tests in `test/MutationKills.t.sol`.
- **A live firing.** A vault missed par, its whole bond paid the shortfall, and it was fired and parked full range by the keeper: [settle and fire tx](https://unichain-sepolia.blockscout.com/tx/0xd715847e7b58b78bba0ac208ec0fa2b80663560579ac9f388b60ca3f297207a7), then 28 park steps, then [`reclaimBond`](https://unichain-sepolia.blockscout.com/tx/0xa2b78f690a4845335f3f61d7a48238bbad7dcf98cce3437292e3d7666f45200a). Every transaction: [research/v7-outsider-and-firing.md](research/v7-outsider-and-firing.md).
- **Live backed vault with two backers.** Backer 1 put in 100 mUSDC, backer 2 put in 50 mUSDC, and the vault's bond is 150 mUSDC. Transactions: [research/backed-curator.md](research/backed-curator.md).
- **The premium is paid live, every hour.** The v9 demo vault charges 2%/yr (v10 keeps the premium). Each hourly settle emits `PremiumPaid` for about 0.0066 mUSDC on a 2,872 mUSDC vault (2% / 8,760 hours), and the bond grows by it: [settle 1](https://unichain-sepolia.blockscout.com/tx/0xb5449c4bfef4046a802c50b1db44b97c14ac10de9414151f4719a137f4440e9c), [settle 2](https://unichain-sepolia.blockscout.com/tx/0xef93b754955eb07841220815527cd231f93779e91fbc00f449ffb9e51e189c8e), [settle 3](https://unichain-sepolia.blockscout.com/tx/0x2c4bce5a3e5740ffc9e1a7cc8539a050129a797b0af71e5abacf7354dd9eb557). Deploy and backing transactions: [research/v9-design.md](research/v9-design.md).
- **Leverage earns ~0 carry.** On the same two real weeks, the static vault's carry fell from 0.406% to 0.012% of capital in the range week and from 0.056% to 0.027% in the down week. A static vault earns no carry by construction. Method: [research/concentration-neutral-carry.md](research/concentration-neutral-carry.md).

| Claim | Test |
|---|---|
| A static narrow range beats par but earns no carry; depositors stay at or above par | `test_staticNarrowRangeEarnsNoCarry`, `testFuzz_staticRangeNeverEarnsCarry` |
| A +36% leveraged vault earns no leverage carry | `test_attack_inRangeVaultIsNotDrained` (v8), `WashBound.test_inRangeVaultIsNotDrained` (v9) |
| v9 par is exact with no fee cap, including the hour v8 clipped | `ExactPar.test_parMatchesOffchain_volatileTail_allSixClippedHours`, `testFuzz_benchmarkIsTheClosedFormWithNoCap` |
| A cross-block wash loses money unless the attacker supplies the pool's depth; a too-thin pool rejects deposits | `WashBound.testFuzz_washNeverProfits`, `test_depositRejectedWhenVaultExceedsDepth`, `test_limit_attackerSuppliedDepthIsNotDeterred` |
| The premium moves exactly P from depositors to the bond, is never paid back, stops once fired | `FloorPremium.t.sol`, `test/invariant/PremiumInvariant.t.sol` |
| A curator that re-ranges ahead of a move earns carry on the excess over its hurdle | `test_skilledRebalancingEarnsCarry` |
| A shortfall against par is paid from the bond; between par and the hurdle nobody is paid | `test_shortfallVsParStillPaidFromBond` |
| Narrowing right after a settle earns nothing | `test_narrowingAfterSettleEarnsNoCarry` |
| A same-block wash cannot move par or lower the hurdle; it can only raise it, never above v9's, at a cost above the carry it saves (v10) | `TwinInsideGrowth.test_sameBlockWashCannotLowerTheHurdleAndLeavesParAlone`, `test_washLiftOfTheTwinCostsMoreThanItSaves`; donations are blocked: `test_hooklessPoolParIsWashable` |
| The carry hurdle credits a range only the fees it earned inside it; a static range still earns no carry; narrowing mid-epoch is not rewarded (v10) | `TwinInsideGrowth.test_twinIsCreditedOnlyForHoursInRange`, `test_narrowingKeepsWhatTheWideRangeEarned` |
| The backed curator is the vault's curator; backers are priced fairly and nobody is diluted | `test_createsVaultAsCurator`, `test_lateBackerAfterLoss`, `test_lateBackerAfterGain` |
| The operator cannot take backer funds; claims never exceed assets | `test_operatorCannotExtractBackerFunds`, `test/invariant/BackedCuratorInvariant.t.sol` |
| Firing, reclaim and redeem pay everyone pro rata | `test_firedReclaimRedeemPaysEveryonePro_rataAndEmpties` |
| `ParHistory` equals the vault's own par over an epoch; a same-block wash is a no-op | `test_matchesVaultParOverAnEpoch`, `test_sameBlockWashIsNoOp` |

## Try it (60 seconds)

- **App:** https://hurdle-app.onrender.com (developer docs at [/integrate](https://hurdle-app.onrender.com/integrate); keeper [health](https://hurdle-worker.onrender.com/healthz)).
- **v10 vault, the current version** (exact par, 2%/yr floor premium, carry hurdle credits only in-range fees, two backers): [v10 Floor](https://hurdle-app.onrender.com/vaults/0x2d367e97F0eb50B2d584e491505DDDd52a27be02)
- **v9 vault** (earlier version, still live): [v9 Floor](https://hurdle-app.onrender.com/vaults/0x7235E889Dfa28198E64fA30744eC6241b7F9e38e)
- **Base vault** (native ETH, static ±10%): [Patient](https://hurdle-app.onrender.com/vaults/0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF)
- **Backed vault** (two backers, `hBACK`): [Backed](https://hurdle-app.onrender.com/vaults/0x46E6929b436c1d1f686b24A3673c6B99473dA5E0)
- **v8 Anchor** (static ±120 ticks, earns ~0 carry): [Anchor](https://hurdle-app.onrender.com/vaults/0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8)

1. Open the app, connect, choose "Demo wallet (testnet only)". It funds a little gas.
2. Swap page: mint test mUSDC from the faucet.
3. Open a vault above. Deposits open for the first 5 minutes after each hourly settle; if closed, the page shows the countdown.
4. On the Backed vault, use the Back tab to put test mUSDC behind the curator.
5. Settle tab: settle the finished epoch and watch par, the bond and carry update.

## How it works

- **Par, in closed form.** For a full-range position of liquidity `L` between two snapshots: `value1 = L·(2·s1 + dfg0·P1 + dfg1)`, where `s` is the pool's sqrt price, `P = s²` and `dfg` is the change in the pool's global fee counter. It does not depend on the swap path. Derivation: [research/benchmark-math.md](research/benchmark-math.md).
- **Manipulation resistance.** `HurdleHook` records a price accumulator before each swap moves the price, so same-block manipulation has no weight, and valuations use a time-weighted average price (TWAP). The vault reads the fee counter as of the block's first swap, so a wash round trip in one block cannot raise par. Donations are blocked. Details: [research/phase3-twap.md](research/phase3-twap.md).
- **Settlement, once per hour.** Beat par: the excess first refills the bond, then the curator earns 20% of the rest as carry. Miss par: the bond pays depositors up to par. A miss that leaves the bond below half its floor fires the curator, and the vault swaps to 50/50 and parks in full range.
- **Backing.** A `BackedCurator` contract is the vault's curator. Backers put bond into the vault for `hBACK`; carry flows to holders by a reward accumulator and shortfalls shrink the bond per token. The operator picks ranges only and cannot touch bond or carry. [research/backed-curator.md](research/backed-curator.md)
- **ParHistory.** Permissionless checkpoints of par over a ring buffer of 1,008 entries per pool; `parReturn(id, from, to)` gives par's return over any window, for lending markets, LP managers or indexes.

Deeper: [par math](research/benchmark-math.md), [concentration-neutral carry](research/concentration-neutral-carry.md), [exact par and the wash bound](research/exact-par.md), [floor premium](research/floor-premium.md), [fee cap (v8)](research/fee-cap.md), [curator economics](research/curator-economics.md), [model audits](research/audit-v7.md).

## Who uses it first

No outside users yet. This is a hackathon build on testnet. Here is who we think adopts it, and in what order.

- **New curators with no track record.** Today a new LP manager has to spend months building a history before anyone deposits with them. A bond replaces that history on day one: "if I do worse than doing nothing, you get paid." Hurdle is worth the most to these managers.
- **Existing curators who are actually good.** Arrakis, Gamma and Charm style managers can run a Hurdle vault next to their usual ones and prove they beat par in public. A curator who beats par gets more backing, which means a bigger bond and room for more deposits. Average curators lose money doing this ([research/curator-economics.md](research/curator-economics.md)), so only good ones will sign up, and that filtering is the point.
- **Backers looking for yield.** Backing a bond pays the floor premium plus a share of the carry, in exchange for taking losses first. That is underwriting curator skill, a yield source that doesn't exist on Uniswap today.
- **Other protocols, through `ParHistory`.** Par is a free public benchmark. Dashboards can rank LP positions against it, and lending markets or indexes can settle against it without trusting any vault.

Path to mainnet: an external audit, then one ETH/USDC pool with small deposit caps and a few invited curators, then open curator creation once the bond and firing have handled real losses.

## Honest limits

- **The floor is bond-bounded.** Depositors end at par only while the bond lasts. In the backtest, a 5% bond leaves 4.3% of positions below par, up to 3.7% of capital at worst, and an earlier deployment left depositors 0.77% below par after two large drops.
- **Testnet only, mock tokens, model audits only.** No external human audit yet; do not rely on the floor with meaningful funds. Live flow on the testnet pools is synthetic or replayed.
- **One pair studied.** The evidence is Uniswap v3 ETH/USDC 0.05% over three 30-day windows and five replayed weeks.
- **The wash bound has holes.** v9 and v10 have no fee cap, so par is exact. A deposit is accepted only while the vault is at most half the pool's third-party in-range liquidity; then a wash trade loses money for any attacker who does not supply that liquidity himself. It is not proved against an attacker who does, against thin price regions away from spot, or against liquidity that leaves after the deposit. For the first, measured in `test_measure_attackerSuppliedDepthWashCost`: an attacker that is the pool's only LP washes for free and the bond pays about 0.15% of wash volume at the minimum allowed depth (0.3% fee tier), so roughly 133x NAV of volume empties a 20% bond. This needs the vault to sit idle or out of range: a vault in range earns the wash fees as a real LP and the bond pays nothing (`test_inRangeVaultIsNotDrained`), so the curator closes the hole by staying in range. Otherwise the bond is the only bound on these cases ([research/exact-par.md](research/exact-par.md)).
- **The curator side is costly.** The average curator burns more than half of a 5% bond (2.9% of capital within 7 days), so supply comes from good curators, not average LPs. A static curator netted +2% to +10% of its bond in four calm weeks and lost about 93% of it in a -14% week ([research/curator-economics.md](research/curator-economics.md)).

## Contracts (Unichain Sepolia, chain 1301)

Explorer: [Blockscout](https://unichain-sepolia.blockscout.com).

**Read this code first: v10 is the current version.** `src/v10/HurdleVaultV10.sol` (vault: settlement, par, premium, carry, firing), `src/v10/BackedCuratorV10.sol` (backing and `hBACK`), `src/v10/HurdleVaultFactoryV10.sol`, `src/v10/ParHistoryV10.sol`, plus the shared `src/HurdleHook.sol` and `src/HurdleOracle.sol`. Its key invariants (the premium moves exactly P to the bond; backer claims never exceed assets; depositors are paid every shortfall vs par up to the bond) are in `test/invariant/PremiumInvariant.t.sol` and `test/v10/invariant/`. `src/HurdleVault.sol` and `src/BackedCurator.sol` are the earlier v7/v8 code still running the older live vaults below; they are kept only so those vaults stay verifiable.

| v10 (current) | Address |
|---|---|
| Factory v10 | [`0x7821F3eFB00bE742e48dd5B43e770bf8D8F64f70`](https://unichain-sepolia.blockscout.com/address/0x7821F3eFB00bE742e48dd5B43e770bf8D8F64f70) |
| BackedCuratorFactory v10 | [`0x8E6866aD279713D60Fc500b8Ed7AFcce292585A6`](https://unichain-sepolia.blockscout.com/address/0x8E6866aD279713D60Fc500b8Ed7AFcce292585A6) |
| ParHistory v10 | [`0x52c80F9215F74D1aF32a620833231dA315A8C1a7`](https://unichain-sepolia.blockscout.com/address/0x52c80F9215F74D1aF32a620833231dA315A8C1a7) |
| Demo vault (2%/yr premium) | [`0x2d367e97F0eb50B2d584e491505DDDd52a27be02`](https://unichain-sepolia.blockscout.com/address/0x2d367e97F0eb50B2d584e491505DDDd52a27be02) |
| Demo BackedCurator (`hBACK`) | [`0xec65c9bfd080025F0F00adb70F3c675D135C48AC`](https://unichain-sepolia.blockscout.com/address/0xec65c9bfd080025F0F00adb70F3c675D135C48AC) |

| Earlier versions, still live | Address |
|---|---|
| Factory v9 (earlier: twin credited the pool-wide fee growth) | [`0x04d29fB96642F00C4c25Af68eD5d4a2AAf9f9C24`](https://unichain-sepolia.blockscout.com/address/0x04d29fB96642F00C4c25Af68eD5d4a2AAf9f9C24) |
| BackedCuratorFactory v9 | [`0x95Df1d4fe0C2823545B189fB3A4CF012B25Cb902`](https://unichain-sepolia.blockscout.com/address/0x95Df1d4fe0C2823545B189fB3A4CF012B25Cb902) |
| ParHistory v9 | [`0x8f58bb5138849b8976e4d1628992087BfFbAb5EC`](https://unichain-sepolia.blockscout.com/address/0x8f58bb5138849b8976e4d1628992087BfFbAb5EC) |
| v9 demo vault (2%/yr premium) | [`0x7235E889Dfa28198E64fA30744eC6241b7F9e38e`](https://unichain-sepolia.blockscout.com/address/0x7235E889Dfa28198E64fA30744eC6241b7F9e38e) |
| v9 demo BackedCurator (`hBACK`) | [`0xA2a78c764D803F8353EfB5DA6F2deaC657618643`](https://unichain-sepolia.blockscout.com/address/0xA2a78c764D803F8353EfB5DA6F2deaC657618643) |
| HurdleHook | [`0x7deB3F0A5218a7eD540EC55D8fbe1d59060E10A0`](https://unichain-sepolia.blockscout.com/address/0x7deB3F0A5218a7eD540EC55D8fbe1d59060E10A0) |
| ParHistory | [`0x5Ca099eE3d5e80CF0371d1C504AbC23e7661bffb`](https://unichain-sepolia.blockscout.com/address/0x5Ca099eE3d5e80CF0371d1C504AbC23e7661bffb) |
| Factory v7 (base vaults) | [`0xB4164bc332414dC3842A4D3752Af4218F094Fc30`](https://unichain-sepolia.blockscout.com/address/0xB4164bc332414dC3842A4D3752Af4218F094Fc30) |
| Base vault, native ETH, ±10% | [`0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF`](https://unichain-sepolia.blockscout.com/address/0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF) |
| Base vault, native ETH, ±2% | [`0x1a8aF87967abdB94137Da74030702e6b9Ef8aD29`](https://unichain-sepolia.blockscout.com/address/0x1a8aF87967abdB94137Da74030702e6b9Ef8aD29) |
| Base vault, mWETH/mUSDC, ±10% | [`0x7854b8dEf4707c7969ABB2070D8E42418d43171f`](https://unichain-sepolia.blockscout.com/address/0x7854b8dEf4707c7969ABB2070D8E42418d43171f) |
| Base vault, mWETH/mUSDC, ±2% | [`0x7e8e237f230Eee3AC762A8EbeD1B98B497eF3db9`](https://unichain-sepolia.blockscout.com/address/0x7e8e237f230Eee3AC762A8EbeD1B98B497eF3db9) |
| Factory v8 (new vaults; carry above the vault's untouched range) | [`0xB356Fdf6EAc09Df48EB0D6eB0b36cE0ECBbf38CA`](https://unichain-sepolia.blockscout.com/address/0xB356Fdf6EAc09Df48EB0D6eB0b36cE0ECBbf38CA) |
| v8 Anchor vault (static ±120 ticks) | [`0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8`](https://unichain-sepolia.blockscout.com/address/0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8) |
| BackedCuratorFactory | [`0x9a2DCf1Ff8ed30c57C54502cAC81c065D2c4a1Da`](https://unichain-sepolia.blockscout.com/address/0x9a2DCf1Ff8ed30c57C54502cAC81c065D2c4a1Da) |
| BackedCurator (`hBACK`) | [`0xCf002c396153368760345b5E698b5671d902c373`](https://unichain-sepolia.blockscout.com/address/0xCf002c396153368760345b5E698b5671d902c373) |
| Backed vault | [`0x46E6929b436c1d1f686b24A3673c6B99473dA5E0`](https://unichain-sepolia.blockscout.com/address/0x46E6929b436c1d1f686b24A3673c6B99473dA5E0) |

## Run the tests

```sh
forge test      # all suites (Dec 2, v10: 773 passed, 0 failed, 13 skipped); the real-swap replay needs REPLAY_CSV
./e2e.sh        # build, tests and invariants, replays, par check, UI data, UI smoke
```

Earlier versions, old addresses and past live stories: [docs/HISTORY.md](docs/HISTORY.md).
