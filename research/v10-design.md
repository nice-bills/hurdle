# Hurdle v10 design

One change on top of v9: the carry hurdle is fair. v9 contracts are untouched; v10 is new code in `src/v10/` with its own factories, on the same hook and pool.

## The problem in v9

The carry hurdle is the "lazy twin": the narrowest range the vault held this epoch, left untouched from the epoch start. v9 credited the twin the **pool-wide** fee growth, as if it were always in range. No real range is. After an hour in which price leaves the range, the twin was credited fees it could not have earned, so the hurdle sat too high.

The replay showed the result: an oracle curator with perfect foresight still earned a little carry, and no causal rule earned any ([winning-curator.md](winning-curator.md)).

## What v10 does

- **The twin is credited the fee growth inside its own range** `[twinLo, twinHi]`, read from the pool (`getFeeGrowthInside`) since the epoch baseline. Hours out of range earn it nothing.
- **Capped at the pool-wide growth** at the block-open price of fee growth (what par reads). So the hurdle never exceeds v9's.
- **Par is unchanged.** Exact par, the floor premium and the depth gate (`MAX_DEPTH_BPS`) are the same as v9.
- **A static range still never earns carry.** It is its own twin, so it earns exactly what its twin earns.
- **Narrowing mid-epoch is not rewarded.** The twin follows a narrowing back to the epoch start, as in v9. It keeps what the wider range earned up to then and the narrower range earns from there. The pool keeps no history of a range's inside growth, so the narrower range's earlier fees cannot be recovered. The wider range earned at least as much as a narrower one inside it, so the twin is over-credited, never under-credited.

## The pin position

v4 clears a tick's fee growth when its last liquidity leaves. The twin's inside growth is read from its ticks, so if the vault moves its own range away from the twin's, the twin's history would be wiped.

So the vault keeps a **1-unit pin position** (salt `SALT_PIN`) on exactly the twin range whenever its own range is somewhere else. The pin goes up before the old position comes down, so a tick never clears in between. A stale pin is removed at the next rebalance, so at most one extra range is ever initialized. When the vault's range is the twin, there is no pin. An empty vault has no twin (hurdle = par).

The pin costs about one wei of each token per rebalance. It is real liquidity, so nothing leaks: its fees are dust, and `test_stalePinIsRemoved` and `test_twinTicksSurviveTheVaultLeaving` check it is created and removed.

## What a same-block wash can do

Par reads fee growth at the block-open price, so a same-block wash cannot move par. The twin's inside growth has no block-open copy in the pool, so it is read live:

- A wash **cannot lower** the hurdle. It only adds fee growth.
- A wash **can raise** it, up to the pool-wide ceiling above, which is exactly v9's hurdle. A raised hurdle means less carry for the curator, never more.
- To lift the hurdle the washer pays swap fees in the twin's range that cost more than the carry it could save (`test_washLiftOfTheTwinCostsMoreThanItSaves`).

Honest limit: the ceiling bound relies on that cost. If an attacker supplies the pool's depth himself, the cost is not a bound (same limit as the v9 wash bound, [exact-par.md](exact-par.md)).

## Result

On the five real weeks, the oracle's carry roughly doubled (+0.65% to +1.39% a week of NAV under v9, +1.49% to +3.00% under v10). The causal rules and the Patient and Chaser baselines did not change: their losses are shortfalls the bond pays, not the hurdle. Depositors stayed at or above par at every settlement. Full table: [winning-curator.md](winning-curator.md).

## Size

Deploy profile (`FOUNDRY_PROFILE=deploy`, via_ir, `optimizer_runs = 1`): `HurdleVaultV10` runtime 24,321 B (limit 24,576, headroom 255 B). `bytecode_hash = "none"` and `cbor_metadata = false` drop the trailing metadata from the bytecode, which keeps the creation code deterministic.

## Tests

`test/v10/**` is the v9 suite ported to v10, plus `TwinInsideGrowthV10` (inside-growth credit, pin lifecycle, narrowing, same-block wash) and an updated `TwinOutOfRangeV10`. Three v9 assertions changed because they assumed the pool-wide credit: the hurdle may now equal par (it is never below it), `test_excursionDoesNotOverstateTheTwin` replaces the v9 overstatement test, and one balance is 1 wei lower (the pin).

## Deployed (Unichain Sepolia, chain 1301)

Same hook, mocks and mWETH/mUSDC pool as v9. Explorer: [Blockscout](https://unichain-sepolia.blockscout.com). Script: `script/DeployV10.s.sol` (`FOUNDRY_PROFILE=deploy`, phase 1 then phase 2), broadcast in `broadcast/DeployV10.s.sol/1301/`.

| Contract | Address |
|---|---|
| HurdleVaultFactoryV10 | `0x7821F3eFB00bE742e48dd5B43e770bf8D8F64f70` |
| BackedCuratorFactoryV10 | `0x8E6866aD279713D60Fc500b8Ed7AFcce292585A6` |
| ParHistoryV10 | `0x52c80F9215F74D1aF32a620833231dA315A8C1a7` |
| Demo backed curator (2%/yr premium) | `0xec65c9bfd080025F0F00adb70F3c675D135C48AC` |
| Demo vault | `0x2d367e97F0eb50B2d584e491505DDDd52a27be02` |
| Vault code | `0x7CAE371cD02D40Ce22C732eB96A52E30ba941d28`, `0xb21dC53A94aB1B515d5181AB7F5E14F58eaF7a97` |

Transactions:

- [HurdleVaultFactoryV10](https://unichain-sepolia.blockscout.com/tx/0x4613abe7e5fac83b109abe92615c4fdfd45f6cc0b96a10e03142cda9f4949e1a)
- [BackedCuratorFactoryV10](https://unichain-sepolia.blockscout.com/tx/0x87054e3932b14494a24f941f1f0809f9b606c2111d1c04f810a0c62e6eb05d32)
- [ParHistoryV10](https://unichain-sepolia.blockscout.com/tx/0x7297da41182ef4a337ddc30f03d282339bf9dd51997739f93929fc0adb7293de)
- [create demo backed vault (premium 200 bps)](https://unichain-sepolia.blockscout.com/tx/0xc400af0fc13b8a210f25d1375a09c99e343399ffb22eb34335b318fa0274e0d7)
- [backer 1 backs 100 mUSDC](https://unichain-sepolia.blockscout.com/tx/0x1da78cb20024342bd6008f08abd9f8c02741a3d5a69f6e3a2680fdbc31610148)
- [first deposit 0.5 mWETH](https://unichain-sepolia.blockscout.com/tx/0x70cb678bc5ebf7788b6a96c295d66e571cba4e350733c2a725b412df0715efac)
- [rebalance +-950 ticks](https://unichain-sepolia.blockscout.com/tx/0x500e85ee0da1b656ef38504544135f8474836f4ace9fe8c72e3d725a22b522ee)
- [backer 2 backs 50 mUSDC](https://unichain-sepolia.blockscout.com/tx/0x50de11b6a6382ce8ac58464318d1b3f403745ead6306f3312e4d9515203798cd), so the bond is 150 mUSDC

The app and keeper use the v9 ABIs for v10: the vault, factory and BackedCurator interfaces are identical.
