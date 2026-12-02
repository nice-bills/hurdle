# Judge panel, round 4 (Dec 2, v9 code)

| Entry | A (Opus) | B (Sonnet) | C (GPT) | Average |
|---|---|---|---|---|
| Zenith | 4.40 | 4.10 | 4.40 | **4.30** |
| **Hurdle** | 4.10 | 4.05 | 4.28 | **4.14** |
| Surety | 3.95 | 3.58 | 4.13 | 3.89 |
| Oath | 3.85 | 3.60 | 3.70 | 3.72 |
| LostWax | 2.98 | 3.13 | 4.08 | 3.40 |
| Cadra | 2.38 | 2.60 | 3.33 | 2.77 |

Second on every card, 0.05 to 0.30 behind Zenith. B: "Hurdle is a near tie with a more useful product shape; I would fund Hurdle second." Originality is now 4.0 to 4.5 (tied with or ahead of Zenith on two cards).

## What cost us (all three agree)
1. **v9 looked undeployed.** The v9 broadcast was not committed and the README had no v9 addresses, so the headline features (exact par, premium, depth gate) "cannot be checked on chain" (A, B). Fixed: broadcast committed, v9 table, live `PremiumPaid` settle links.
2. **Version sprawl.** v7, v8 and v9 side by side; C read `src/HurdleVault.sol` as the main vault. Fixed in part: "read v9 first" code map. Full archive move skipped: the older live vaults and the app still use that code.
3. **Wash bound hole is unsized** (B, C). In progress: a test that measures the attacker-supplied-depth case against the bond.
4. **No winning curator on show** (A). Live evidence shows how curators lose (the firing), not why a good one joins.

## Not verified by any judge
No judge completed `forge test` (missing submodules in fresh clones). Our own run is quoted in the README.
