# UHI11 round 4: Judge A

Repo paths are relative to each clone in `judge-repos/`.

## 1. Scores

| Rank | Entry | Orig (30%) | Exec (25%) | Impact (20%) | Func (15%) | Pres (10%) | Weighted |
|---|---|---|---|---|---|---|---|
| 1 | E1 Zenith | 4.5 | 4.5 | 4.0 | 4.5 | 4.5 | **4.40** |
| 2 | E2 Hurdle | 4.5 | 4.0 | 4.0 | 4.0 | 3.5 | **4.10** |
| 3 | E5 Surety | 4.0 | 4.5 | 3.5 | 3.5 | 4.0 | **3.95** |
| 4 | E3 Oath | 3.5 | 4.5 | 3.5 | 3.5 | 4.5 | **3.85** |
| 5 | E4 LostWax | 3.0 | 2.5 | 2.5 | 4.0 | 3.5 | **2.98** |
| 6 | E6 Cadra | 2.5 | 2.0 | 2.5 | 2.5 | 2.5 | **2.38** |

**Can the benchmark be beaten by leverage or wash trading?** Only Zenith and Hurdle tackle leverage directly. Zenith scores per unit of liquidity. Hurdle's carry hurdle is the narrowest range the vault held during the epoch (`src/v9/HurdleVaultV9.sol:1022`, `:781`). Oath, Surety, LostWax and Cadra compare against a full-range position with the same capital, so a narrow in-range position beats them on leverage alone. LostWax even tests that it does (`contracts/test/LostWaxHook.t.sol:56`). Oath and Surety make leverage unattractive for the curator: the bond covers the full downside, while the fee is only 20% of the upside. Depositors still pay a fee in calm periods.

## 2. Per entry

**E1 Zenith**
- Strength: the passive control sleeve shares the same pool and the same swaps, and scoring is per unit of liquidity. Its scoring rule was picked by attacking six candidate rules on mainnet data (README "Can skill be measured").
- Strength: settlement is symmetric at 20%, a circuit breaker tracks the best value against the control, and the Reactive Cron keeper runs live ([tx](https://sepolia.uniscan.xyz/tx/0x085d14ff62defa1085023c5aea47a917bb8ba0e279a333e9b41da526963632e8)). An external audit was followed by regression tests (`test/ZenithAuditFixes.t.sol`).
- Weakness: a static range that the price leaves scores non-zero, and the score depends on when anyone pokes a checkpoint. The team admits a curator can collect a fee without skill, up to its bond (README:188, :406).
- Weakness: the hook has 37 bytes of room left (README:239), so the fix cannot go in the hook. Only one pool and three curator slots, taken first come, first served.

**E2 Hurdle**
- Strength: the most complete economics. Shortfall against par is paid in full from the bond, and carry is earned only above both par and the narrowest range held. Anyone can back a curator with transferable `hBACK`, and `ParHistory` is a public par oracle.
- Strength: the evidence is strong. Every one of the 21 claim-to-test names exists, and those I opened test the stated claim (`test/ConcentrationCarry.t.sol`, `test/WashBound.t.sol`). Par matches an offchain reference on replayed weeks, 138 of 163 planted bugs are caught, and a live firing is linked. The keeper health check returned `ok`, with a lag of 3 blocks and 25 vaults.
- Weakness: the README leads with v9 (floor premium, exact par without the fee cap), but the contracts table (README:96-120) lists only v7/v8 addresses. I could not find a deployed v9 address.
- Weakness: parallel copies of the v7/v8 and v9 code and tests (`src/v9/`, `test/v9/`, `script/port-v9-tests.py`), about 24.5k lines of Solidity. That is costly to review. The README is dense with version history and jargon.
- Weakness: curator economics are harsh by the team's own numbers: about 93% of the bond lost in a -14% week, and the premium's break-even point sits far above its 5% cap (README:16, :94).

**E5 Surety**
- Strength: several curators manage slices of one hook-owned pool. Enforcement runs inside the swap, the breaker freezes without slashing, a full-range anchor holds 10%, and a thin-pool fee guard exists. Attack tests exist as named (`test/SuretyAttacks.t.sol`).
- Strength: a slash is recorded live and can be checked with one `cast logs` command.
- Weakness: the benchmark is full range with the same capital, so leverage earns the fee in calm markets. The hook takes 161k gas per swap against 121k with no hook.
- Weakness: no hosted app, and the video is "to come" (README:55). Demo-ability depends on running things locally.

**E3 Oath**
- Strength: the benchmark needs no capital and matches a real full-range position to the wei on a mainnet fork (`test/fork/F1_Identity.t.sol`). The 35 bp tolerance band comes from measured replay error. Coverage is 98.7%.
- Strength: the boundary snapshot needs no keeper, and spot-price manipulation at settlement is tested (`test/unit/OathVault.Settle.t.sol`).
- Weakness: a vault may hold at most 0.25% of the pool's active liquidity (README:268), about $40k on ETH/USDC. One curator per vault, and the benchmark is per unit of capital, so leverage counts as outperformance.
- Weakness: the live site is a backtest viewer, not a deposit app. There are no partner integrations (README:252).

**E4 LostWax**
- Strength: a free, unfunded trial run before deposits ("wax" before "bronze") is a fresh idea. The live app has a faucet, and a keeper workflow keeps generating swaps.
- Weakness: there is no bond at all. A trial lasts 30 minutes and costs nothing, so a curator can start many trials and cast only the lucky one. The leverage test confirms that concentration alone qualifies (`test/LostWaxHook.t.sol:56`).
- Weakness: valuation uses the spot price, guarded only within a block (`src/LostWaxHook.sol:821`). Trial fees are credited from global fee growth (`:221`). The suite has 31 tests.

**E6 Cadra**
- Strength: mandates (corridor, minimum width, concentration) are enforced on rebalance. A Reactive watcher is meant to park the vault when its band is breached, and the bond capacity multiplier grows with the track record.
- Weakness: the "Pace" benchmark passes zero fee growth (`contracts/src/CadraHook.sol:833-841`), while the README says it includes passive fees (README:129, contradicted at :167). The vault counts fees only once they are collected on a liquidity change, so ordinary fee income becomes "outperformance".
- Weakness: by its own README (README:84), the Reactive round trip was never seen end to end. The last commit fixes a bond unit mismatch in settlement. The README is heavy on marketing.

## 3. Fund one

Zenith. It alone faces the hard question head on: its per-liquidity twin makes concentration score zero in range, and it publishes the out-of-range hole instead of hiding it. Its audit-to-regression discipline and live Reactive automation make it the most credible to take toward production.

## 4. E2: three changes before Dec 3, ranked

1. **Deploy v9, or stop leading with it.** Either put v9 factory and vault addresses (with a live settle) in the contracts table, or move the v9 features under a "built, not deployed" heading. Right now the headline features cannot be checked on chain.
2. **Cut the README to one current version.** Put one short paragraph near the top on why Hurdle answers leverage and wash trading better than a per-capital benchmark. Move v7/v8 material to `docs/HISTORY.md`, and say why the v8 contracts and the v9 copies both exist.
3. **Show a curator who wins.** Add a live or replayed vault where a curator who re-ranges earns real carry above the narrowest-range hurdle, next to the existing firing. Today the live evidence shows how curators lose, not why a good one would join.

## What I could not verify

- **Tests: none run to completion.** My `forge test` on zenith started fetching missing nested git submodules from the network. I killed it. It may have left partial content under `zenith/.git/modules` and `zenith/lib/uniswap-hooks/lib/openzeppelin-contracts`, and the clone should be re-checked or re-cloned. Most other clones also have empty `lib/` folders. Timestamps suggest another process was touching these clones at the same time. All test claims above were checked by reading code and confirming that named tests exist, not by running them.
- **Live apps:** all four app URLs and Hurdle's worker returned HTTP 200, but only as HTML shells. I did not drive the apps in a browser. I did not open any onchain transaction.
- I did not read Cadra's web app and was not given a Cadra URL. I did not check Oath's fork tests against an archive RPC.
