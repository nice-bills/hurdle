# Audit v7: native ETH, single-unlock rebalance, ERC20 shares, oracle base, factory allowlist

Scope: `git diff master...HEAD -- src test script` on branch `native-eth` (be83a38, d2097b7, be87773, ad90304).
Baseline: `forge test` passes 166 tests (1 skipped). PoCs: `test/audit/AuditV7PoC.t.sol`. Each PoC asserts the
property that should hold and **fails** on the current source. Run them with:

    forge test --match-path test/audit/AuditV7PoC.t.sol -vv

No src changes. Nothing committed.

## Verdict

**No-go for a deploy that holds real money. Go for the testnet v7 bundle** (mock tokens, plain ERC20 + native ETH)
once H1 is fixed or the vault's token scope is enforced. With plain ERC20s and native ETH, I found no bug that
loses or locks funds in the four commits. H1 is the exception: it needs a token with a transfer hook, but nothing
stops a vault from being created on such a token.

## Findings

| ID | Severity | Title | PoC |
|---|---|---|---|
| H1 | High (needs a hook token) | Reentrant deposit overwrites `totalSupply`: any depositor steals the vault | `V7ReentrantDepositErc20PoC` |
| M1 | Medium (needs a hook token) | The native lock does not cover withdraw: phantom supply locks others' NAV | `V7ReentrantWithdrawNativePoC` |
| M2 | Medium (documented, not fixed) | The dynamic-fee example gets the 1000% APR fee-credit cap: wash drain 12.5x the 0.05% tier | `V7DynamicFeeCapPoC` |
| L1 | Low | Share mints and moves outside transfer/deposit/withdraw emit no `Transfer` | `V7MissingTransferEventsPoC` |
| L2 | Low / deploy trust | Factory trusts `vaultCode0/1`: `isVault` is true for any code | `V7FactoryCodeTrustPoC` |
| I1–I7 | Info | See below | – |

---

### H1. Reentrant deposit overwrites `totalSupply`, so any depositor can steal the vault (ERC20 vaults)

`deposit()` caches `supply = totalSupply` before `_pull`, then writes `totalSupply = supply + shares` at the end.
The v7 reentrancy lock (`_enterEth`) runs **only in native vaults** (`if (!_isNative()) return;`). In an ERC20
vault, nothing stops a token callback during `_pull` (ERC777 `tokensToSend`, or any token with a sender or
receiver hook) from re-entering `deposit`. The inner deposit mints S2 shares and sets `totalSupply = T + S2`.
The outer deposit then writes `T + S1`, which erases S2 from the supply but leaves it in the attacker's balance.

PoC (`test_poc_reentrantDepositStealsOtherDepositors`): an idle vault with ALICE holding 20e18 shares (10 + 10
tokens). The attacker deposits 1e18 shares and, from its token hook, deposits 20e18 more.
- `totalSupply` = 21e18, but the share balances sum to 41e18.
- The attacker puts in 10.5e18 of each token and withdraws 20.5e18 of each: all of ALICE's money.
- ALICE's `withdraw` then reverts, because the supply is 0.

This bug is also in v6 (v6 had no lock at all). v7 adds a lock and a test for a hostile token1
(`test_nativeLockBlocksReentryDuringDeposit`) but applies it only to native vaults. README says "plain ERC20"
only, but the factory admits any token pair on an allowlisted hook, and `isVault` gives such a vault a stamp
of approval.

Fix:
- Use one transient `nonReentrant` on every state-changing external function (deposit, firstDeposit, withdraw,
  settle, rebalance, postBond, reclaimBond, transfer, transferFrom), for **both** vault kinds.
- Separately, re-read `totalSupply` after `_pull`, or pull last.

### M1. In native vaults the lock blocks nested deposits but not nested withdrawals: phantom supply

The same cached `supply` in `deposit()`. In a native vault the lock rejects a nested `deposit`, but `withdraw`
does not check the lock. If the depositor's token1 hook calls `withdraw(w)` during the outer deposit's
`token1.transferFrom`, the withdraw burns w shares and pays out fairly. The outer deposit then writes
`totalSupply = (T + w) + S1`, which puts w ownerless shares back into the supply.

PoC (`test_poc_withdrawInsideNativeDepositLeavesPhantomSupply`):
- `totalSupply` = 31e18 against 21e18 owned shares.
- ALICE's value falls from 20.0e18 to 13.5e18, locked forever.
- The attacker loses almost nothing: it withdrew at fair value and keeps only a 1e18 position.

This is griefing, not theft, but it locks funds. It also needs a hook token (token1). The H1 fix covers it.

### M2. The dynamic-fee example hook gets the 1000% APR fee-credit cap (12.5x the tier it charges)

`maxFeeAprBps` is set from `key.fee`. On a dynamic-fee pool, `key.fee` is the flag `0x800000`, so the cap is the
ceiling, 100_000 bps (1000% APR). `HurdleDynamicFeeHook` charges `BASE_FEE = 500` (the 0.05% tier, whose
calibrated cap is 80%). The fee level cancels out of the wash economics: par credit / attacker cost ≈ par's
virtual liquidity / non-attacker liquidity. So the only thing that changes is the cap, and it is 12.5x looser.

PoC (`test_poc_dynamicFeePoolDrainsBondBeyondTierCalibration`, the same dominant-LP wash as
`FeeCapAttack.t.sol`, idle vault): one epoch drains 1.14e16 wei of bond, against 9.13e14 on a static 0.05% pool
(**12.5x**). That is ~11.4 bp of NAV per hour. A 2% bond on an idle or out-of-range vault lasts under a day.

README Limits and the hook's NatSpec mention the ceiling, so this is a known risk rather than a surprise. Still,
it is the one place where v7 widens how far par can be manipulated, and the example is designed to be
allowlisted.

Fix: make `maxFeeAprBps` a constructor argument that the factory bounds per hook or per tier. Alternatively,
when `key.fee` is dynamic, have the factory read a hook-declared base fee, for example an
`IHurdleOracle.feeTierForCap()`. Do not allowlist the example on a factory that holds real money until then.

Also checked:
- Can the dynamic fee move NAV or par's price? No. Both use the TWAP and block-open fee growth from the base,
  which the subclass does not touch.
- Can the dynamic fee make the vault's own rebalance swaps expensive? Only up to `500 + 20 × maxTickDeviation`
  pips, because the gate holds spot within `maxTickDeviation` of the 10-minute TWAP the fee reads. That is
  ≤ 0.15% at deviation 50, and the fee goes to LPs.

### L1. Share mints and moves without `Transfer` events

Shares are now ERC20, but several paths change `balanceOf` and emit no `Transfer`:
- `_reward`: carry to the curator, and the **settler bounty**, which is transferable.
- `crystallize`: owner → curator and bond.
- `_payShortfall`: the curator's re-lock.
- `reclaimBond`: bond shares → curator.

Event-indexed balances (explorers, subgraphs, aggregators) then diverge from `balanceOf`. A keeper's bounty
shares show up as tokens it sends without ever having received. A withdrawer who pays crystallized carry is shown
holding `paidShares` more than it has. Also, `totalSupply` includes `bondShares`, which no `balanceOf` holds.

PoC (`test_poc_settlerBountyMintedWithoutTransferEvent`): the keeper receives 1.68e14 shares and no `Transfer`
event names it.

Fix:
- Emit `Transfer(0, settler, bounty)` and `Transfer(owner, curator, paidShares - toBond)`.
- For bond shares, either emit to and from a sentinel holder or document it.
- Document that `sum(balanceOf) = totalSupply - bondShares`.

### L2. Factory takes its code holders on trust

`HurdleVaultFactory` concatenates `vaultCode0.code ++ vaultCode1.code` and marks the result `isVault`, with no
codehash check. A factory pointed at any other code registers it as a vault.

PoC (`test_poc_factoryRegistersArbitraryCodeAsVault`): a 212-byte contract that keeps deposits gets
`isVault == true`.

This is deploy-time trust, the same as trusting the factory's own code. But depositors (and the README) treat
`factory.isVault` as the check, so they would now also have to verify both holders' bytecode by hand.

Fix: pass the expected `keccak256(code0 ++ code1)` to the constructor and check it there. Even better, store it
as a public immutable so the UI can show it next to the published build hash.

Checked and fine:
- The `61 <len> 80 600c 6000 39 6000 f3` holder preamble is 12 bytes, and CODECOPY reads from offset `0x0c`.
- The two halves fit EIP-170: the 26,293-byte initcode splits into two ~13.1 KB halves.
- The concatenation equals the creation code (`test_factoryCreatesNativeVault`).
- Constructor args are appended after the full creation code, as Solidity expects.
- The allowlist cannot be bypassed: `isOracleHook[key.hooks]` is checked, and the vault's oracle *is*
  `key.hooks`, with PoolId derived from the same key.

---

### Informational

- **I1. The allowlist trusts the subclass.** `HurdleOracle` relies on the subclass to forward `beforeSwap`,
  block donations, and not use return-delta permissions.
  - A subclass that forgets `_hurdleBeforeSwap` makes `referenceFeeGrowth` fall back to live fee growth, so
    same-block washes would lift par.
  - A subclass with `afterRemoveLiquidityReturnDelta` makes `n0` negative in `_rebalanceInUnlock`, and
    `uint256(n0)` wraps.
  - The allowlist is fixed at construction, so this is a review duty for whoever deploys. The factory could
    reject return-delta flags by checking the hook's address bits.
- **I2. The code holders are not prefixed with STOP (`0x00`).** Calling `vaultCode1` runs mid-bytecode bytes.
  This is harmless because the vault needs Cancun (tstore), and Cancun includes EIP-6780, so SELFDESTRUCT
  cannot erase a holder. SSTORE2-style holders usually prefix `0x00` anyway.
- **I3. The README still says** "Shares are non-transferable internal balances (no ERC20)" and "Plain ERC20 pools
  only: native ETH ... unsupported", and the vault NatSpec still says the oracle "is not checked here". All
  three are stale after v7.
- **I4. `HurdleHook` dynamic-fee pools are still accepted** (judge L5). The live hook never sets a fee, so such a
  pool charges 0. No funds are lost, but the factory could reject `0x800000` when `key.hooks == HurdleHook`.
- **I5. `decimals()` is always 18,** but shares are minted in token1 value units. On a 6-decimal token1 (USDC),
  wallets will show shares 1e12x too small.
- **I6. `withdraw` always pays `msg.sender`.** A contract that cannot receive ETH cannot exit a native vault
  directly. Now that shares are transferable, it can move them out first; before v7 they were stuck.
- **I7. Secondary-market buyers bypass the deposit window and the `DeficitOutstanding` gate.** They inherit the
  pending recoup and carry, so NAV per share overstates a share's claim whenever `deficit > 0` or the vault is
  ahead of par. Any integration that prices shares at NAV/share (lending, AMMs) will misprice them. Consider a
  `convertToAssets`-style view net of the pending recoup and carry.

## Reviewed with no finding

**Native ETH**
- msg.value handling: `_enterEth` parks `msg.value` in `PENDING_SLOT`. `_idle0 = balance - pending` stays
  correct through the nested settle, park and fee realization inside `deposit`. `_holdExcessEth` requires
  `msg.value >= amount0`, which includes the liquidity leg, and runs before any later `_idle0` read, so there is
  no underflow window on the vault's own code path.
- The refund is the last call, after unlocking; a re-entrant deposit from it is consistent (existing tests).
- ETH sends in withdraw: all state is final before `_pay0`. Re-entry into withdraw or deposit is consistent.
- `receive()` accepts ETH only from the PoolManager.
- Stray ETH from selfdestruct, or from a `take(ETH, vault)` by any locker, is a donation into NAV. It is
  equivalent to a token1 transfer, which was already possible before v7: it gives the donor no profit and only
  costly griefing (> 2% of NAV to un-park or to cross the floor).
- `settle{value}` runs only for currency0 == 0. A leftover `sync` in the same transaction can only revert the
  caller's own transaction. `take` of native ETH goes through `receive()`.

**Single-unlock rebalance**
- The net deltas `n0`/`n1` have the right signs: removal ≥ 0, the exact-input swap is negative in and positive
  out, the add is negative.
- `amountIn ≤ a0 - target0` keeps `idle + n ≥ 0`.
- The swap limit is the same intersection band as before.
- Partial fills: the liquidity is computed from the actual post-swap balance and spot, and the rest stays idle,
  as before. `RebalanceIncomplete` still works.
- Hook re-entry during the unlock cannot reach `unlock` again (the PoolManager is locked), so nested
  withdraw, deposit or rebalance calls revert.

**ERC20 shares**
- `from`/`to` curator is blocked for both `transfer` and `transferFrom`, so `approve` gives no bypass.
- Transfer-to-self works.
- Dead shares are immovable: there is no allowance from `address(0)`.
- `deficit`, `_excluded()` and the gross-ups depend only on aggregate depositor supply, which a
  depositor-to-depositor move leaves unchanged.
- There is no withdraw-on-behalf.
- The fired-state and deposit-window logic is unaffected.
- `allowance` is in slot 16; slots 0–15 are unchanged, and the tests' `SLOT_START_NAV = 13` still holds. The
  vaults are not upgradeable anyway.

---

## Re-review (commit c2cf479)

`forge test`: **172 passed, 0 failed, 1 skipped**. The PoCs in `test/audit/AuditV7PoC.t.sol` are now regression
tests that pass: they assert `Reentrant`, the 8_000 cap, the logged mints, and `CODEHASH`. HurdleVault runtime is
24,538 B, which leaves 38 B of headroom.

### Fix check

| ID | Status | Notes |
|---|---|---|
| H1 | **Fixed** | One transient `_lock` on deposit, firstDeposit (via `_enterEth`, now for ERC20 vaults too), withdraw, transfer/transferFrom, postBond, both rebalances, settle and reclaimBond. `totalSupply` is now `+=`/`-=`. The `supply` still cached in deposit (for amounts and `start.nav`) cannot go stale under the guard. |
| M1 | **Fixed** | The nested withdraw reverts `Reentrant` (`test_guardCoversEveryEntryPointDuringDeposit`). |
| M2 | **Fixed** | A dynamic-fee key's cap comes from `hurdleCapFee()`. The example returns 500, which gives `maxFeeAprBps = 8_000`. A hook without the function, such as HurdleHook, reverts `DYNFEE`, which also closes I4 (HurdleHook dynamic-fee pools charging 0). |
| L1 | **Fixed, with documented gaps** | Bounty, carry, crystallize and the bond-share burn are logged. By convention, bond shares count in the curator's log balance. The 1000 dead shares are not logged, so the log-derived supply is 1000 short. |
| L2 | **Fixed** | The constructor checks `keccak256(code0 ++ code1)` against a hash it is given and exposes `vaultCodeHash`. The hash is still deployer-supplied (the script computes it from the same build), but it is now public, so a UI can compare it with the published build hash. |
| I3 | Fixed | README updated. |
| I1, I2, I5–I7 | Open (Info) | Unchanged. |

### Regression hunt

- **Guard on paths reached from inside other flows:**
  - The self-calls `settleForWithdraw`, `crystallize` and `park`, and `unlockCallback`, do not take the lock. So
    deposit, rebalance, reclaim and withdraw can still settle and park from inside the lock.
  - No internal path calls a guarded external function. `settle()` is never called from inside the vault, and
    `_transfer` is only reachable from transfer/transferFrom.
  - Every early return (`_rebalance` after a fire, `_settle` same-block) unlocks in its wrapper. Reverts roll
    the transient lock back.
- **Views** are unguarded, which is correct. A hook that reads `nav()` mid-flow could see a stale value, but
  only allowlisted hooks run during a flow, and they do not.
- **Withdraw fallbacks:** the try/catch around `settleForWithdraw` and `crystallize` is unchanged, and neither
  self-call takes the lock. So "withdraw is never blocked by settlement or price failures" still holds.
- **ETH refund ordering:** `_exitEth` refunds before `_unlock`, and withdraw pays ETH before `_unlock`. Callbacks
  from the refund or payout can no longer re-enter, which is strictly safer than v7 before the fixes.
  - **Behaviour change (Info):** a contract that deposits or transfers vault shares from its own `receive()`
    (for example a future DepositQueue or zap) now reverts. Such contracts must act after the call returns.
- **Keeper flows:** the keeper uses settle, rebalance and swaps, which are covered by `V3Features` (bounty), the
  invariant suite (keeperSettle, rebalance, transferShares) and the native fire/park/reclaim tests, all green.
  `script/Keeper.s.sol` is unchanged and does not use `poolKey()`.
- **`poolKey()` removed:** no caller in `script/`, `app/` or the worker sources. **But the app ABIs are stale:**
  `app/shared/abi/HurdleVault.json`, `app/web/public/abi/HurdleVault.json` and `app/web/src/shared/abis.ts`
  still list `poolKey` and a nonpayable `deposit`, and lack transfer/approve. Viem will refuse `value` on a
  native deposit until the ABIs are regenerated. This is a deploy-checklist item, not a contract bug.
- **New M2 trade-off (Info):** the example's real fee climbs to 1% (20x the base) in volatile periods, while the
  cap stays calibrated on 0.05%. Real fee bursts are then clipped more often and count as curator excess, so
  depositors' fee credit is under-counted in exactly those hours. This is the curator-favourable direction
  (no bond drain) and is documented in the README.
- **Size:** 38 B of headroom. Any further vault fix will need code cut elsewhere first.

### Final verdict

- **Go for the testnet v7 deploy** (mock tokens, plain ERC20 and native ETH), once the app/worker ABIs are
  regenerated.
- **Still no-go for real money** until an external human audit (unchanged README caveat).
