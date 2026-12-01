# Hurdle history

The [README](../README.md) describes the current version only. This file keeps the earlier deployments, addresses and live stories, moved here so the README stays short. Nothing below is needed to use Hurdle today.

## Version summary

| Version | Date | What changed | Status |
|---|---|---|---|
| v3 | 2026-11-21 | First live firing: two -9.5% legs fired Patient v3 on 2026-11-22; its 5% bond did not cover them, so depositors ended 0.77% below par | superseded |
| v4 | 2026-11-22 | mWETH was the bond token; a +544-tick move fired Reckless at the 16:39 settle | superseded |
| v5 | 2026-11-26 | Bond and NAV in mUSDC; Reckless fired on chain on 2026-11-26 15:58 UTC | read-only in the app |
| v6 | 2026-11-26 | Current hook (`HurdleHook`) and mWETH/mUSDC pool; Patient, Chaser, Reckless | hook still in use by v7 and v8 |
| v7 | 2026-11-29 | Native ETH vaults, ERC20 shares, oracle-hook factory | current base vaults |
| v8 | after v7 | Carry only above max(par, the vault's own range left untouched) | current factory |
| backed | 2026-12-01 | `BackedCurator`, hBACK backing token | current |

## Legacy addresses (Unichain Sepolia, 1301)

v5 (factory start block 68852678, read-only):

| Contract | Address |
|---|---|
| Hook | `0x3FB6cbbAA8c703830c126F59416DBe249d5D50A0` |
| Factory | `0x77d21c4464290826651583eF6cF43dC1018d9e74` |
| Patient | `0xE4192E10c36d46bfBE8aCD7dDe5e1e0978410c50` |
| Chaser | `0xd4D69331910E6753B26984d6a082bb16Aa972398` |
| Reckless | `0x594560B41d30DC10D82a2633757036b840C07075` |
| mWETH / mUSDC | `0x0Df1c576d01f4AD434B13b28B5d7F7e78e129AD0` / `0xabE4E10B0B42d0A9f8c2D8f55Be6848a42abf97a` |
| Liquidity / swap routers | `0xA97298DDf3676B6fd3002E5404c8345f36b4c479` / `0xa33a2d3271ff358d5F62999D3148B00940F7fC54` |

Earlier audit-fix and pre-audit deployments are superseded; their addresses are in [research/deploy.md](../research/deploy.md#deployment-history) and `script/out/deploy-1301-v*.json`.

The sections below are copied unchanged from the old README.

## Unichain Sepolia (1301)

**Live v7 (deployed 2026-11-29, block 69105118), next to v6:** native ETH vaults, ERC20 shares, oracle-hook factory. Same hook and mocks as v6; its own factory and a native ETH / mUSDC pool. Full output: `script/out/deploy-1301-v7.json`.

| Contract | Address |
|---|---|
| HurdleVaultFactory v7 (allowlist: the v6 hook) | [`0xB4164bc332414dC3842A4D3752Af4218F094Fc30`](https://sepolia.uniscan.xyz/address/0xB4164bc332414dC3842A4D3752Af4218F094Fc30) (verified; code hash `0x7674a39f…25b1bb`) |
| Vault code data contracts | `0x9B097468BbfC00c34e6E217308510fc7f58F9C64` / `0x633f7c7A4516A035Df2F88C23626318321e9b4A0` |
| Native ETH / mUSDC pool id | `0x0bb0c4d196734a7b06588992d9bca1b22739207c79e43dff6c20b3d571c41411` (currency0 = address(0), fee 500, spacing 10, v6 hook) |
| Patient (ETH, ±10%, native) | [`0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF`](https://sepolia.uniscan.xyz/address/0xDAcde96d06576F46aaD0a4d120Ddf659A92bd0eF) |
| Chaser (ETH, ±2%, native) | [`0x1a8aF87967abdB94137Da74030702e6b9Ef8aD29`](https://sepolia.uniscan.xyz/address/0x1a8aF87967abdB94137Da74030702e6b9Ef8aD29) |
| Patient (mWETH/mUSDC, ±10%, ERC20 shares) | [`0x7854b8dEf4707c7969ABB2070D8E42418d43171f`](https://sepolia.uniscan.xyz/address/0x7854b8dEf4707c7969ABB2070D8E42418d43171f) |
| Chaser (mWETH/mUSDC, ±2%, ERC20 shares) | [`0x7e8e237f230Eee3AC762A8EbeD1B98B497eF3db9`](https://sepolia.uniscan.xyz/address/0x7e8e237f230Eee3AC762A8EbeD1B98B497eF3db9) |

Native vaults: `firstDeposit` / `deposit` take ETH as `msg.value` (the app sends it); bond, NAV and shares are in mUSDC. Bond 10%, carry 20%, min bond 2%, epoch 1 h, same as v6 Patient / Chaser. Seeded with 0.0004 ETH per native vault, 1 mWETH per ERC20 vault, 0.0205 ETH of full-range depth in the native pool. First live v7 settle: [`0xf3715c71…`](https://sepolia.uniscan.xyz/tx/0xf3715c7195cbaf724e23c098d10c2f0582c7e6d31abb7330d42b68b56dd89efc) (keeper, ERC20 Patient v7, 2026-11-29 14:07 UTC). Since 2026-11-29 the keeper also runs round trips and arbitrage on the native pool (sized to its depth, `*_native` actions), and the native pool depth was topped up with `script/AddNativeDepth.s.sol` (about 0.045 ETH of full-range liquidity in total). Native vaults still hold only about $2 each, so their carry is dust; the ERC20 Chaser v7 beat par at all of its first five settles, about 0.3 mUSDC of carry each.

**v6 (deployed 2026-11-26, block 68869576), still running:**

| Contract | Address |
|---|---|
| HurdleHook | [`0x7deB3F0A5218a7eD540EC55D8fbe1d59060E10A0`](https://sepolia.uniscan.xyz/address/0x7deB3F0A5218a7eD540EC55D8fbe1d59060E10A0) |
| HurdleVaultFactory | [`0xC39f0C0979dc16d26Af834bcadcc81d6638A74A3`](https://sepolia.uniscan.xyz/address/0xC39f0C0979dc16d26Af834bcadcc81d6638A74A3) |
| Patient vault (±10%) | [`0x22e97BDB1E4B29033b729B0B7B6D59B56C9d095B`](https://sepolia.uniscan.xyz/address/0x22e97BDB1E4B29033b729B0B7B6D59B56C9d095B) |
| Chaser vault (±2%) | [`0xaCd6a6228D29a099BA269B2b3d39745b24C3fD24`](https://sepolia.uniscan.xyz/address/0xaCd6a6228D29a099BA269B2b3d39745b24C3fD24) |
| Reckless vault (±1%, 2.5% bond, built to get fired) | [`0x45ADcEcE45Cade3f8850019fAcf34ed99D0DF82D`](https://sepolia.uniscan.xyz/address/0x45ADcEcE45Cade3f8850019fAcf34ed99D0DF82D) |
| mWETH (currency0) | `0x2B9e6d4312673e34d8df5fa239dfb4da89c8324F` |
| mUSDC (currency1, bond / NAV token) | `0xd256e8097Eda8785449Fc50BA2d15357b72b3bac` |
| Liquidity / swap routers | `0x13f75772a65Ef4eBD8Ae855D1C05c38F0d14199D` / `0xae190c96b3E1369f4610831CC2f033A57F9741B7` |
| Depositor (holds the vault shares; not the curator, so the bond covers it) | `0xE1cCCD969F34E0f7d435CeA96C63c4d78E95aD03` |

Three vaults, created through the factory (`isVault` true); factory deployed at block 68869576. Full output: `script/out/deploy-1301.json`.
**Token order (same as v5, flipped from v4):** the mocks sort so currency0 is mWETH and currency1 is mUSDC (`wethIs0 = true`). The bond, NAV, par and vault shares are all in token1, so in v5/v6 they are mUSDC (6 decimals); in v4 they were mWETH. The app, worker and keeper read the order from the deployment (no hard-coded order).
The app, worker and keeper (the Render worker, plus `script/Keeper.s.sol` for scripted moves) run against v6 and v7 (v7 vaults are listed in `deployment-1301.json` under `v7`; synthetic flow and arbitrage run on both the v6 pool and the native pool) (the keeper's arbitrage target tick comes from `keeperTargetTick` in `app/shared/deployment-1301.json`: -196800, the post-move tick, for both pools). The curator bot only re-centres Patient and Chaser: Reckless is deliberately unmanaged so it gets fired.

**v6 live story (2026-11-26, all UTC, testnet, synthetic flow):**
- 19:42:58, block 68869750: a scripted swap moved the price by −555 ticks (about −5.4%), to tick −196800 ([tx `0x402b94…`](https://sepolia.uniscan.xyz/tx/0x402b945d81e588353cca92c34cb009ab4defa46b5d9d2c2f52ca48637a3d8974)). The keeper then held spot at that target.
- 20:41 settle: Reckless (±1%, out of range) missed par by 144.9 mUSDC; its bond paid, and it was `Fired` and parked full range in the same transaction ([tx `0xdf4810…`](https://sepolia.uniscan.xyz/tx/0xdf4810ad8b49326d66bbe131f4b769f8bff84c7d16d9130b077f10b1c0df25ae)); `rebalance(0,0)` now reverts `AlreadyParked`.
- Patient and Chaser missed too; their bonds paid 50.3 and 102.9 mUSDC. The curator bot repaid both deficits (`postBond`) at about 20:50:41 ([Patient](https://sepolia.uniscan.xyz/tx/0xfc720161e75786a3a1c390a2b23d4b385115ed47c197b1dba7b839b78285d0f4), [Chaser](https://sepolia.uniscan.xyz/tx/0xd6b8eeb8c638dcee234a8f30fe7f5b86aa82c32a560f15fb010c3dfcaf62c030)). That was after the 300 s deposit window, so the worker now checks deficits every 60 s and right after each settle.
- ~21:00: Chaser was re-centred (it had been out of range since 19:42; the bot's single strict `rebalance(.., 200)` kept reverting `RebalanceIncomplete`). Done by hand in two steps, `rebalance(c−200, c+200, 10000)` then `(…, 200)`; the bot now does the same two steps.
- From 22:42 every hourly settle beat par: Chaser's curator kept ~0.35 mUSDC carry per hour, Patient's ~0.07, depositors ended above par, and the keeper was paid its settler bounty (`SettlerPaid`) each time ([Chaser settle 01:45 UTC](https://sepolia.uniscan.xyz/address/0xaCd6a6228D29a099BA269B2b3d39745b24C3fD24#events)). This is the reward side running live, with no human input.
- Carry has shown live: v6 spent its first epochs out of range, then the keeper's flow (raised to 2 mWETH per round trip) let the in-range Chaser earn carry every hour (lines above). Under replayed real flow (2h20m of 2026-11-07 swaps sent through the live pool, [research/live-replay.md](../research/live-replay.md)) Chaser beat par in both fully covered epochs with 0.54 mUSDC of carry each, and Patient missed one epoch (bond paid 1.63 mUSDC) and beat the next. The offline replays on real swap data remain the main evidence.

**History (details and addresses: [research/deploy.md](../research/deploy.md#deployment-history), `script/out/deploy-1301-v*.json`):**
- v5 (2026-11-26, factory `0x77d21c4464290826651583eF6cF43dC1018d9e74`): a scripted −593-tick move at 15:00 fired Reckless at the 15:58 settle; Patient and Chaser paid 50 / 40 mUSDC and were refilled. Kept read-only in the app.
- v4 (2026-11-22): a +544-tick move fired Reckless at the 16:39 settle (missed by 2.4% of NAV); the curator reopened Patient and Chaser deposits with `postBond`. Pool depth added with `script/AddDepth.s.sol` so the park could finish. mWETH was the bond token.
- v3 (2026-11-21): two −9.5% legs fired Patient v3 at the 11:02 settle on 2026-11-22; its 5% bond did not cover two 9.5% drops on the thin pool (depositors ended 0.77% below par: the guarantee is par while the bond lasts).
- Earlier audit-fix and pre-audit deployments are superseded; addresses are in research/deploy.md.

## Old Layout, Run and Coverage notes

The previous README also carried a long layout table, run commands, a coverage figure (2026-11-29: 197 tests passing, 94.6% lines, 80.3% branches) and a long Limits list. The current README keeps the run commands and the limits that matter; the full limits text is in git history (`git log -p -- README.md`).
