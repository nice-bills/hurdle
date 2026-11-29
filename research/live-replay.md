# Live replay: real mainnet ETH/USDC flow on the Unichain Sepolia pool

Goal: the live vaults' settles should reflect market-like trading, not synthetic pokes (judge-review-v6, "Path to 4.5", item 5).

## Method
- Source: `data/weeks/2026-11-07.csv`, real Uniswap v3 ETH/USDC 0.05% swaps on Ethereum mainnet (same fee tier as the live pool). Window: unix 1794394800 to +3 h (585 swaps; mainnet in-range tick range 30 to 46 ticks per hour, so a calm window that stays inside the TWAP guard).
- Runner: `app/worker/scripts/live-replay.ts`. It sends each swap through the live `PoolSwapTest` router from the throwaway wallet, at the swap's real relative time (1x speed), with the real direction.
- Direction: mainnet token0 is USDC. USDC in (buy WETH) becomes mUSDC in, mWETH out, price up. WETH in becomes mWETH in.
- Exact-input swaps. Decimals match on both sides (USDC 6, WETH 18), so raw amounts scale directly.

## Scaling
`scale = live in-range pool liquidity / median mainnet in-range liquidity of the window` = 1.068e17 / 1.149e19 = 0.0093. Each swap's input is multiplied by it, so price impact per swap matches mainnet's. Scaled gross input over the 3 h plan: 52,663 mUSDC and 27.1 mWETH (mock tokens minted from the public faucet as needed).

## TWAP guard
Before each swap the script reads spot and the hook's 10-minute TWAP. The swap's price limit is set to TWAP +/- 35 ticks (hook limit is 50), so it partial-fills at the bound; if spot is already at the bound it skips. Result: max |spot - TWAP10| before any replayed swap was 26 ticks. No deposit or rebalance was blocked by the replay.

## What ran (2026-11-29, UTC)
- 07:47:22 to 10:08:46: 351 swaps landed (log: `research/live-replay-swaps.jsonl`, every tx hash). Another 111 sent txs reverted on chain (unexplained; likely a stale RPC read against the price limit; cost gas only, no pool effect). From 10:08 to 10:46 the public RPC failed (HTTP errors) and 123 swaps were skipped. So the flow covers about 2h20m of the 3h window, not all of it.
- Wallet gas: 0.000798 ETH before, 0.000311 ETH after (about 0.0005 ETH for ~460 txs). No shortfall.
- The keeper bot kept running (round trip and arbitrage back to target tick -196800 every 10 minutes) and settled all vaults on schedule. The replay did not touch those wallets.

## Settles
Epochs are 1 h. Settle 1 is a partial epoch (replay started 07:47, epoch began ~07:22). Epochs 2 and 3 are fully inside the replay (epoch 3 up to 10:08, ~45 of 60 min). Epoch 4 had no replay (keeper pokes only).

| Epoch | Vault | Settle (UTC) | Result | par vs NAV (mUSDC) | Carry take / shortfall | Tx |
|---|---|---|---|---|---|---|
| 2 | Chaser | 09:23:54 | BEAT | 5938.865 / 5941.586 | take 0.544 | `0x7e2fc77faa9ec7b8a127deb3835244cb52700ebf81c5db54a9101f7805d19265` |
| 2 | Patient | 09:22:28 | MISS | 5859.117 / 5857.482 | bond paid 1.634 | `0x41f9171c5764995ebad433f30161c3b38a761df8e37ca59d47813fb0767bf41b` |
| 2 | Reckless | 09:23:55 | BEAT | 5835.293 / 5835.294 | take 0 | `0x1cb3dd74c080ece3be6c4ead1c5122718dc910fd6b1b96ae34adda1729ae54b3` |
| 3 | Chaser | 10:24:01 | BEAT | 5946.666 / 5949.356 | take 0.538 | `0xccb0e12fb5069af5ce7a30cfa440a5b113b2c93e0cfcf64ac2c8f9bd062c91ad` |
| 3 | Patient | 10:22:56 | BEAT | 5863.836 / 5867.099 | take 0.652 | `0x1227436d3723ff75dec6fb4103bcb74e4ed8aa4a93efa44cfae996a52cc6bc42` |
| 3 | Reckless | 10:24:01 | MISS | 5840.283 / 5840.281 | bond paid 0.0023 | `0xe3e9f82aeb5081123495e83371c20757652ddcf611fbd3df7bc4745ed70bacc6` |
| 1 (partial) | Chaser | 08:23:05 | BEAT | 5939.020 / 5942.699 | take 0.736 | `0xa59bf00ca3ca2067f82ea1bee5807391f870c088552f00648618b2e58b97a214` |
| 1 (partial) | Patient | 08:22:03 | BEAT | 5862.664 / 5862.902 | take 0.048 | `0xaf861ba95a257af5f85a76fd4696fb6b6b00e48f5e02bb02d7df758f87d0371d` |
| 4 (no replay) | Chaser | 11:24:57 | BEAT | 5949.077 / 5950.886 | take 0.362 | `0x3ca4f547775b7be5e592399f658cac058e87c991551ed4f282707991987ace02` |

Headline: under replayed real flow, the Chaser curator beat par in both fully covered epochs and earned carry of 0.544 and 0.538 mUSDC (Settled.take; the curator's carry in new shares, minus the 5% keeper bounty). Patient missed one epoch (bond paid 1.63 mUSDC, about 0.03% of NAV, refilled by the next beat) and beat the next with 0.652 take. Misses are real: the curator takes the risk.

Caveats: the carry is small because the pool is small and fees are 0.05%. Reckless's miss is dust (0.0023). Settles at the epoch ends are the keeper's, so the first one includes pre-replay synthetic flow.

## Rerun
```
cd app/worker && npm i
npx tsx scripts/live-replay.ts plan   --start 1794394800 --hours 3   # scale and totals, no txs
npx tsx scripts/live-replay.ts run    --start 1794394800 --hours 3   # real time, ~3 h; log in research/live-replay-swaps.jsonl
npx tsx scripts/live-replay.ts report --from-block <block>           # Settled events of the three vaults
```
- Options: `--csv`, `--guard` (ticks, default 35), `--speed` (1 = real time), `--log`.
- Key: read from `~/.config/hurdle/uitest.key` (override with `KEY_FILE`); never printed. The wallet needs a little ETH (about 0.0001 ETH per 100 swaps at 0.0015 gwei); mocks are minted by the script.
- The script reads `app/shared/`, not `app/worker/shared` (a stale build copy of the v5 deployment).
- Pick calm hours: `python3` over the CSV, net tick move and range per hour (hours with 100+ tick ranges risk the 50-tick guard and are skipped or partially filled).
