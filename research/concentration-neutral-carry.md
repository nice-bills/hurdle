# Concentration-neutral carry (v8)

## The critique

Par is per unit of capital. A narrow static range is leveraged liquidity: in a calm, in-range market it beats par by its concentration factor with zero skill (`test/FeeCapAttack.t.sol`: a +-120 tick vault earns +36% of NAV against par's 0.44%, about 82x), and in v7 the curator took 20% of that excess as carry. Zenith avoids this by scoring per unit of liquidity against a passive twin, so concentration alone scores zero (`research/field-map.md`).

Goal: keep the depositor floor (a shortfall against plain par is paid from the bond) and pay carry only on return above a concentration-adjusted hurdle.

## Candidates

Notation: `s` is sqrtPrice, `P = s^2`, `dfg` is the per-liquidity fee growth delta over the epoch, `nav0` and `s0` are the epoch's starting NAV and price, `[a, b]` is a range in sqrtPrice, `V_R(s)` is the token1 value of one unit of liquidity of range R at price s.

**(a) Leverage-matched par.** Scale par's fee term by `k = 2 s0 / V_R(s0)` (liquidity per capital against full range). Closed form and cheap, but it fixes only the fee side. The principal side of a range is `V_R(s1)/V_R(s0)`, whose impermanent loss is also about `k` times par's. Keeping par's principal and scaling only fees gives a hurdle a static range cannot meet in any move (it carries `k x` the IL but is credited only par's IL), while scaling both is candidate (b). Rejected: wrong hurdle in every trending epoch.

**(b) Lazy twin at the same range.** Hurdle = what the vault's own range would be worth if put in at the epoch start and never touched. Closed form: `nav0 * (V_R(s1) + fees) / V_R(s0)`, where `fees` is the fee growth over the epoch valued on the same range. By construction a static vault equals its twin, so it earns zero carry ("paid for managing, not for leveraging").

**(c) Per-liquidity scoring like Zenith.** Needs time-weighted liquidity, so path-dependent state (an accumulator updated on every rebalance, deposit and withdraw) and a notion of "the passive twin" per liquidity unit. Not closed form; the hook has no per-vault state. Rejected for gas and surface.

**max(par, benchmark).** Adopted on top of (b): carry is paid only on return above both. The depositor floor is untouched: shortfall is still `par - nav`.

## Choice: (b), with two decisions that make it cheap and safe

1. **Fees are pool-wide fee growth, not fee growth inside the range.** `feeGrowthInside(R) <= feeGrowthGlobal` always, so crediting the twin `L' x dfg_global` (as if always in range) is an upper bound of what any static copy of R can earn. A static vault therefore can never beat it (zero carry, strictly), and it reads exactly the data par already uses: the hook's block-open `referenceFeeGrowth` and the TWAP. Exact `feeGrowthInside` was rejected for now: after a rebalance the old range's ticks are cleared once the vault is its only LP, so it needs dust liquidity to keep them initialised (extra storage, an extra modify-liquidity per rebalance and per settle), and the vault is already within 134 bytes of EIP-170 (`forge build --sizes`).
2. **The twin's range is the narrowest range the vault held since the last baseline.** Settlement and deposit re-baselines set it to the current range; a rebalance to a narrower range replaces it. Without this, "be wide at the settlement snapshot, narrow right after" would keep the twin wide and re-open the leverage carry every epoch (`test_narrowingAfterSettleEarnsNoCarry`). Width is compared in ticks; the twin is `nav0` bought into that range at `s0`, so a first epoch that starts idle is measured too.

Carry formula (everything else in `_reward` / `crystallize` unchanged):

    excess  = nav - par                  (as in v7)
    recoup  = min(excess, deficit grossed up)   (as in v7: the bond refills from par excess first)
    gap     = max(0, twin - par)
    carry   = carryBps * max(0, excess - recoup - gap)

`gap = 0` reproduces v7 exactly. The bond refill ("recoup") still uses the excess over par, since it repays depositors for compensation the bond already paid them; it is not carry.

## One-sentence judge explanation

Carry is charged only on return above what the vault's own range would have earned if left untouched all epoch (credited with the pool's whole fee growth), so concentration alone earns nothing and only managing the range earns the 20%.

## Criteria

| Criterion | (a) | (b) as built | (c) |
|---|---|---|---|
| Closed form / cheap | yes | yes: 2 `getAmountsForLiquidity`, 2 mulDiv, one storage slot (the twin's two ticks); +1 SSTORE per settle, none per swap | no (accumulator) |
| Manipulation: same-block wash, donate, sandwich | block-open fee growth | block-open fee growth + TWAP, same inputs as par. A wash cannot lift or lower the twin; donations are blocked by the hook; rebalance sandwiches are bounded by the existing price bands | needs new snapshots |
| Gas | small | settle: two extra `getAmountsForLiquidity` calls and one SSTORE of a packed slot (not measured separately); rebalance: one SLOAD and a compare; swaps: 0 | per-action |
| Explainable | partly | yes (above) | yes |
| Testable | weak | exact: static vault equals its twin to a few wei (`test_staticNarrowRangeEarnsNoCarry`) | hard |

## What it does to the real replays

Same two weeks of real ETH/USDC swaps, hourly settlement (`test/Replay.t.sol`). Bond paid by each vault and depositor-vs-par are unchanged (minimum depositor/par over all settlements: 1.00007 and 1.00005); only carry moves. Carry as % of starting capital:

| Week | Vault | v7 carry | v8 carry |
|---|---|---|---|
| Range (Oct 31) | Patient (static +-10%) | 0.406% | 0.012% |
| | Chaser (re-centres +-2%) | 0.689% | 0.261% |
| ETH -14% (Nov 7) | Patient | 0.056% | 0.027% |
| | Chaser | 0.222% | 0.083% |

The static Patient loses essentially all of its carry (it was leverage). The Chaser keeps about 40%: the part it earns by moving the range, above its own lazy twin.

## Tests (`test/ConcentrationCarry.t.sol`, plus the updated v7 suites)

- `test_staticNarrowRangeEarnsNoCarry`, `testFuzz_staticRangeNeverEarnsCarry`: a static narrow range in a calm, in-range market beats par by more than 1% and earns at most dust of carry; depositors at or above par.
- `test_attack_inRangeVaultIsNotDrained` (FeeCapAttack): the +-120 ticks / +36% wash scenario earns no leverage carry (v7 would have paid about 7% of NAV).
- `test_skilledRebalancingEarnsCarry`: a curator who re-ranges ahead of a +3% move beats par and its twin and is paid `carryBps` of the excess over the hurdle.
- `test_shortfallVsParStillPaidFromBond`, `test_aboveParBelowTwinPaysNothing`: floor unchanged; between par and the twin nobody is paid.
- `test_narrowingAfterSettleEarnsNoCarry`: the timing game earns nothing.
- `test_sameBlockWashCannotMoveHurdle`, `test_washBeforeSettleDoesNotLowerCarry`, `test_donationCannotRaiseTheTwin`.
- Existing carry tests that used a static range as their "good curator" now use `_skilledEpoch` (a curator who positions ahead of a move); the deficit invariant's handler infers the recoup from the deficit instead of from `take`, since carry is no longer a fixed fraction of the excess.

## Residuals

- The twin's fees are an upper bound, so a curator must beat the best case of its own static range. That is conservative for the curator (a vault that is out of range for part of the epoch gets less than its twin), never for depositors.
- "Narrowest" is by tick width. A range that is wider but skewed toward the price can have more liquidity per capital at one moment than a narrower one; the twin does not model that. The v7 cap on rebalances (4 per epoch) and the swap bands bound how much a curator can reshuffle.
- Exact `feeGrowthInside` for the twin (needs dust liquidity to keep the old ticks initialised) would pay a re-centering curator for the in-range time its static copy lost. It does not fit in the vault's remaining bytecode; a follow-up could move `previewDeposit` / `previewWithdraw` to a lens contract to make room.
- Every vault now pays out less carry, so the v7 "Chaser beat par and earned carry" live claims are v7 numbers.

## Deployment (Unichain Sepolia)

Deployed alongside v7 with `script/DeployV8.s.sol` (`FOUNDRY_CONFIG=script/foundry.deploy.toml`, curator key from the environment, never logged); same hook, mocks and mWETH/mUSDC pool as v6/v7. The v7 factory, the v7 vaults and the user's vault are untouched. Output: `script/out/deploy-1301-v8.json`; broadcast: `broadcast/DeployV8.s.sol/1301/run-latest.json`.

| Contract | Address |
|---|---|
| HurdleVaultFactory v8 (allowlist: the v6 hook; start block 69295723) | [`0xB356Fdf6EAc09Df48EB0D6eB0b36cE0ECBbf38CA`](https://unichain-sepolia.blockscout.com/address/0xB356Fdf6EAc09Df48EB0D6eB0b36cE0ECBbf38CA) (verified) |
| Vault code data contracts | `0xA974cf423cC6D3c5dbC0B9AA559f8d769A311Aee` / `0x47b4B7E7bBad305B1175b0D8Db42eD9966e0DBf9` |
| Vault code hash | `0x8b009a3b0dbd661240f9b1bd87a236b2cc2863d38d2c43c0b727463117703534` |
| Anchor vault: static ±120 ticks (±1.2%), mWETH/mUSDC, bond 10%, carry 20%, epoch 1 h | [`0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8`](https://unichain-sepolia.blockscout.com/address/0xEE56411B152622A2BAdFa1c95Bc41C65f575C4B8) (verified) |

Runtime size of the v8 vault: 24,442 B of 24,576 (`forge build --sizes`, 134 B of headroom; v7 had 38 B).

| Step | Transaction |
|---|---|
| vault code data contract 0 | [`0x09725ce2…`](https://unichain-sepolia.blockscout.com/tx/0x09725ce269a0e7944ccb14f3416f459d8ae7c13554eaa6a9b1420f9dec794b5a) |
| vault code data contract 1 | [`0x18043bd7…`](https://unichain-sepolia.blockscout.com/tx/0x18043bd76ea47dcd9958c825acd6baa0ce653ba501377e12af34e2a16dc3336c) |
| HurdleVaultFactory v8 | [`0x0331c88b…`](https://unichain-sepolia.blockscout.com/tx/0x0331c88b8377791ce1d68627ea938028b317559894a6869f926423d310549fd1) |
| `create` (Anchor vault) | [`0x809c344d…`](https://unichain-sepolia.blockscout.com/tx/0x809c344d744c3980c0e06a034485868defc5aedbb808f0b304934f1780f11976) |
| approve mUSDC | [`0x59bc6167…`](https://unichain-sepolia.blockscout.com/tx/0x59bc61679eefd2a8a03d7ab6c8b907108c50100793bf295905e3f04b5987fa76) |
| approve mWETH | [`0xc9e620cf…`](https://unichain-sepolia.blockscout.com/tx/0xc9e620cf54e4feb2d77e01600fc85d44d8675f05dd21dcd6093342e250b60b25) |
| `postBond` | [`0x3a43b8a8…`](https://unichain-sepolia.blockscout.com/tx/0x3a43b8a87dd318d850ca14a589c4abc71acbd67ccd9ea2b5e32e824906c2d38b) |
| `firstDeposit` | [`0xbe037df0…`](https://unichain-sepolia.blockscout.com/tx/0xbe037df0444684ccbcae71dfc276bffaa14e1d45d5566ffc51cd60b8c2d4668b) |
| `rebalance(-196900, -196660)` | [`0x4c121419…`](https://unichain-sepolia.blockscout.com/tx/0x4c12141985d11a2d94a82afde65984c09ce550460048ecf88f114c24655acb62) |

The Anchor holds 1 mWETH plus about 2,010 mUSDC in a static range around spot, with the curator's 10% bond. Nothing re-ranges it (it is not in the curator bot's list), the worker's indexer follows the v8 factory so the keeper settles it, and under v7 rules its leverage would have earned carry every hour the keeper's flow keeps it in range; under v8 it should show carry near zero while depositors stay at or above par.

## Follow-ups

- `BackedCuratorFactory` creates vaults through the v7 factory (its constructor takes the factory, so a v8 one is `new BackedCuratorFactory(v8 factory)` via `script/DeployBacked.s.sol`); the deployed one and the Back panel were left alone. Deploy one on v8 and point `deployment.backed` at it.
- The create flow reads the factory through `V7_FACTORY` in `app/web/src/lib/chain.ts`, which now resolves to the v8 factory; rename it to `CREATE_FACTORY` when the create view is next edited.
- Exact `feeGrowthInside` for the twin (see Residuals) and a lens contract for the preview views.
