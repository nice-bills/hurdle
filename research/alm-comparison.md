# Hurdle vs production curated-liquidity / ALM vaults

Researched 2026-12-01 from each protocol's docs, contract source and audits. Every cell has a source in brackets (list at the end). "Not found" means we looked in the docs and contracts and found nothing; it does not prove the feature is absent. Protocols that publish fee numbers only in a UI or marketing page are marked as such.

Questions: (a) benchmark against a passive position? (b) fee basis, (c) manager bond or collateral that compensates depositors, (d) how a bad manager is removed, (e) can third parties back a manager, (f) settlement / accounting frequency.

## Summary table

| | (a) Benchmark | (b) Fee basis | (c) Bond pays depositors for underperformance | (d) Removing a bad manager | (e) Third-party backing | (f) Accounting frequency |
|---|---|---|---|---|---|---|
| **Arrakis** (V2 / Modular) | None found [A1][A3] | % of gross LP trading fees collected. V2: `managerFeeBPS`, settable by the manager up to 10000 bps (100%), no timelock [A1]. Modular: `managerFeePIPS` per vault; increases go through submit then finalize with a timelock, decreases are immediate [A4] | None found [A1][A3][A4] | Vault owner calls `setManager` at any time (V2) [A1]; Modular owner sets the executor, public-vault ownership sits behind a multi-day DAO timelock [A3]. Depositors' only recourse is to exit | None found | Fees collected on rebalance and on mint/burn (`_applyFees`) [A2]; Modular: not found |
| **Gamma** (Hypervisor, V3 and V4 multiposition) | None found [G2][G4] | % of gross earned fees. Docs: 14-20% of earned fees per vault [G2]. Contract default `fee = 5` means 1/5 = 20% of fees collected, while the code comment says 10% [G1] | None found [G1][G2] | Single `owner`; rebalance is `onlyOwner`; owner can be changed with `transferOwnership` [G1]. Depositors exit by withdrawing | None found | Fees skimmed and compounded at each `_zeroBurn` (deposit, withdraw, rebalance, compound) [G1]; rebalance on price-move triggers [G4] |
| **Charm** (Alpha Vaults v1, Alpha Pro v2.1) | None found [C1][C2] | v1: governance-set protocol fee on collected trading fees, `feesToVault * protocolFee / 1e6` [C1]. Pro: per-vault `managerFee` (can be up to 100%) plus protocol fee, both on collected fees; protocol fee hard-capped at 25% [C2][C3] | None found [C1][C2] | v1: governance can `setStrategy` / `setKeeper` [C1]. Pro: the manager is the vault creator and hands off by `setManager` / `acceptManager`; depositors exit [C2] | None found | At each `rebalance()`; Pro: manager-set `period` (seconds) must elapse between rebalances [C2] |
| **Steer** (Smart Pools, Liquidity Kit hooks) | None found; docs mention a backtesting toolkit only [S1] | 15% performance fee on fees earned, split equally between strategist, Steer and Steer nodes; "no upfront or management fee" [S1] | None found. "Smart Bonds" is protocol-owned-liquidity bonding, not a manager bond [S1] | Not found | Not found | Not found; docs give no rebalance frequency [S1][S2] |
| **Ichi** (Vaults v3) | None found [I2] | 10% performance fee on swap fees by default, taken from fees; factory governance sets base fee and affiliate split [I1][I2] | None found | Vault is owned by its creator; only the owner can `rebalance`. If the owner stops, the vault goes out of range and depositors must withdraw [I2] | None found | Deposits start earning at the next `rebalance()`, withdrawals stop earning at the last one; owner-controlled period with a 1% TWAP-deviation guard [I2] |
| **Bunni v2** (Uniswap v4 hook) | None found [B2][B3] | No curator fee. The am-AMM manager receives all swap fees and sets the fee, and pays rent to LPs through an auction [B1][B4]. Without a manager, fee is volatility-based dynamic fee [B3] | Partly. The manager posts a deposit (at least rent times K blocks, K = 7200 by default) but it pays rent to LPs; it is not paid out against underperformance [B4][B5] | Automatic: a higher rent bid replaces the manager after K blocks, minimum +10% bid step [B4][B5]. Governance sets the whitelist of rebalance solvers [B6] | Not found (bids are open to anyone, but the bidder is the manager, not a backer of one) | Rent per block; swap-fee setting per block; rebalance check after every swap [B1][B4][B6] |

## Details and caveats per protocol

### Arrakis
- V2 core: `uint16 public managerFeeBPS` (line 49), `setManager` is `onlyOwner` with no delay (line 214), `setManagerFeeBPS` is `onlyManager` and only requires `<= 10000` (lines 224-232), fee is a share of collected fees `fee * managerFeeBPS / hundredPercent` (lines 386-389) [A1]. Fee is on gross fees collected, with no benchmark and no hurdle.
- `rebalance` is `onlyManager` (ArrakisV2.sol line 245-247) [A2].
- Modular: owner configures modules and the executor; "public vault ownership is immutably behind a multi-day timelock (controlled by the Arrakis DAO)"; private vaults have no timelock [A3]. Fee increases use `submitIncreaseManagerFeePIPS` then `finalizeIncreaseManagerFeePIPS` after a timelock; `decreaseManagerFeePIPS` is immediate [A4].
- Current docs describe Arrakis Pro as a service for token issuers; fee terms are not published and the docs send you to a contact form [A5].
- Audits: V2 core (WatchPug, Sherlock, StateMind), Modular (ChainSecurity Jul 2024, Watchpug Mar 2023), Pashov Mar 2026 on V4 modules and the standard manager [A6][A7].

### Gamma
- `fee = 5` is a divisor, so 1/5 = 20% of fees collected at each `_zeroBurn`; the doc comment on `rebalance` says "10% of earned fees since last rebalance"; the FAQ says 14-20% [G1][G2]. We report the FAQ range and flag the mismatch.
- `rebalance(...)` is `nonReentrant ... onlyOwner` (line 279); `transferOwnership` is the only handover path (line 619) [G1].
- Audits: OpenZeppelin Jan 2024 (ClearingV2), Consensys Diligence and Arbitrary Execution Mar 2022 (Hypervisor/UniProxy) [G3]. Bug bounty up to $50k [G5].
- DefiLlama API TVL for "gamma" was about $2.2M when queried 2026-12-01 [X1].

### Charm
- Alpha Vaults v1: `AlphaStrategy.rebalance()` requires `msg.sender == keeper` (line 92); governance can replace the strategy (AlphaVault line 563) and keeper (AlphaStrategy line 160) [C1]. Protocol fee taken from collected trading fees (AlphaVault lines 384-391) [C1].
- Alpha Pro v2.1: `rebalance()` at line 394 enforces `period` (line 488); `managerFee` set via `setManagerFee` (line 874); manager and protocol fees are applied to collected fees (lines 565-579) [C2]. Cantina review (9-12 Jun 2025, 15 findings) confirms the 25% protocol-fee cap [C3].
- A DefiLlama search snippet showed Charm v2 TVL of about $1.3M in Nov 2026; we could not re-fetch the page, so treat as unverified [X2].

### Steer
- Only one fee statement found: 15% performance fee on fees earned, split three ways [S1]. Liquidity Kit page says the full package "is not yet available" [S2].
- DefiLlama API TVL for "steer-protocol" about $11.8M on 2026-12-01 [X1]. Largest of the group we could price.

### Ichi
- Default 10% performance fee, from swap fees: "$100 in fees sends $10 to the protocol and reinvests $90"; custom structures for partners [I1]. Vault owner alone can rebalance; governance controls only the global base fee and split [I2].
- DefiLlama API TVL for "ichi" about $4.2M on 2026-12-01 [X1].

### Bunni v2
- The nearest thing to market-based curator discipline in this set: the am-AMM manager is chosen by auction, pays rent per block, and is replaced automatically by a higher bid [B1][B4][B5]. This is a price for the right to manage, not a guarantee to depositors. The deposit covers rent; there is no payout when the manager underperforms a benchmark.
- Rebalancing is autonomous (no external keepers): after each swap, if the LDF changed, excess liquidity is computed and a swap intent goes to flood.bid, executed only by whitelisted solvers (set by governance) plus the am-AMM manager [B6][B7].
- Fee when no manager is active: dynamic volatility fee `min(f_min + k (p/p_twap - 1)^2, f_max)` [B3].
- Security: audits by Trail of Bits (Jan 2025), Cyfrin (Jun 2025), Pashov [B8]. Exploited on 2 Sep 2025 for about $8.4M (rounding in idle-balance accounting on two pools); as of the 4 Sep 2025 post-mortem withdrawals were open, deposits and swaps paused, no relaunch date [B9]. The repo README warns not to use the code in production as is [B10]. DefiLlama showed roughly $0.26M TVL on 2026-12-01 (partial read of a very large JSON, low confidence) [X3].

### Other Uniswap v4 hook ALMs
- Steer Liquidity Kit hooks and Gamma V4 multiposition vaults are covered above [S2][G6]. No other v4 hook ALM with documented benchmark or bond semantics was found. See also research/prior-art.md.

## Findings that matter for the README
1. No protocol in this set benchmarks the manager against a passive position. Fee bases are all gross collected fees (or a flat auction rent in Bunni's case).
2. Nobody posts a bond that pays depositors. Bunni's deposit pays rent to LPs and is the closest thing; Arrakis, Gamma, Charm, Steer and Ichi: none found.
3. Removal is owner or governance discretion everywhere except Bunni (automatic by outbidding) and Hurdle (automatic when the bond is spent).
4. Charm Pro and Arrakis V2 let the manager set its own fee up to 100% of fees; Arrakis Modular added a timelock on increases.
5. Our earlier claim "often paid on any return above a benchmark, including leverage" was unsourced and not supported by this research. Removed from the README.
6. Third-party backing of a manager: not found anywhere.

## Hurdle side (for reference)
- Benchmark: par (passive full-range) plus the vault's own untouched range; carry of 20% only above both. README "What Hurdle is".
- Shortfall: paid from the curator bond hourly, up to the bond. Fired when the bond cannot pay. Backers hold `hBACK`. `ParHistory` is the public par record. See research/backed-curator.md and research/benchmark-math.md.
- Testnet only (Unichain Sepolia), unaudited, no TVL.

## Sources
- [A1] Arrakis V2 vault storage: https://github.com/ArrakisFinance/v2-core/blob/main/contracts/abstract/ArrakisV2Storage.sol
- [A2] Arrakis V2 vault: https://github.com/ArrakisFinance/v2-core/blob/main/contracts/ArrakisV2.sol
- [A3] Arrakis Modular vault configuration: https://github.com/ArrakisFinance/arrakis-docs/blob/main/src/text/arrakisModular/architecture/configuration.md
- [A4] Arrakis Standard Manager docs: https://github.com/ArrakisFinance/arrakis-docs/blob/main/src/autogenerated/ArrakisStandardManager.sol/contract.ArrakisStandardManager.md
- [A5] Arrakis Pro: https://docs.arrakis.finance/arrakis-pro
- [A6] Arrakis audits page: https://docs.arrakis.finance/audits
- [A7] Arrakis V2 audit PDFs: https://github.com/ArrakisFinance/v2-core/tree/main/audit
- [G1] Gamma Hypervisor: https://github.com/GammaStrategies/hypervisor/blob/master/contracts/Hypervisor.sol
- [G2] Gamma FAQ, fees: https://docs.gamma.xyz/gamma/lp-vaults/faq/using_gamma
- [G3] Gamma audits: https://docs.gamma.xyz/gamma/learn/audits
- [G4] Gamma dual-position strategies: https://docs.gamma.xyz/gamma/lp-vaults/strategies/dual-position-strategies-base-limit
- [G5] Gamma security FAQ: https://docs.gamma.xyz/gamma/lp-vaults/faq/security
- [G6] Gamma strategies (V4 multiposition): https://docs.gamma.xyz/gamma/lp-vaults/strategies
- [C1] Charm Alpha Vaults v1: https://github.com/charmfinance/alpha-vaults-contracts/blob/main/contracts/AlphaVault.sol and https://github.com/charmfinance/alpha-vaults-contracts/blob/main/contracts/AlphaStrategy.sol
- [C2] Charm Alpha Pro v2.1: https://github.com/charmfinance/alpha-contracts-v2.1/blob/main/contracts/AlphaProVault.sol
- [C3] Cantina review of alpha-contracts-v2.1: https://cantina.xyz/portfolio/8136772e-2dd4-443e-99c1-5f96011a972c
- [S1] Steer Smart Pools: https://docs.steer.finance/flagship-apps/smart-pools
- [S2] Steer Liquidity Kit: https://docs.steer.finance/flagship-apps/liquidity-kit
- [I1] Ichi protocol fees: https://docs.ichi.org/home/protocol-fees
- [I2] Ichi vault build: https://docs.ichi.org/ichi-docs-v3/ichi-vaults/technical-concepts/vault-build
- [B1] Bunni am-AMM concept: https://docs.bunni.xyz/docs/v2/concepts/amamm
- [B2] Bunni technical overview: https://docs.bunni.xyz/docs/v2/technical/overview/
- [B3] Bunni fees concept: https://docs.bunni.xyz/docs/v2/concepts/fees
- [B4] BidDog (am-AMM implementation) README: https://github.com/Bunniapp/biddog/blob/main/README.md
- [B5] BidDog AmAmm.sol (bid, deposit >= rent*K, 10% step): https://github.com/Bunniapp/biddog/blob/main/src/AmAmm.sol
- [B6] Bunni rebalancing concept: https://docs.bunni.xyz/docs/v2/concepts/rebalancing and BunniZone: https://docs.bunni.xyz/docs/v2/technical/core/zone
- [B7] BunniHook docs: https://docs.bunni.xyz/docs/v2/technical/core/hook
- [B8] Bunni audits: https://docs.bunni.xyz/docs/v2/audits/
- [B9] Bunni exploit post-mortem (4 Sep 2025): https://blog.bunni.xyz/posts/exploit-post-mortem/
- [B10] bunni-v2 README: https://github.com/Bunniapp/bunni-v2/blob/main/README.md
- [X1] DefiLlama API, queried 2026-12-01: https://api.llama.fi/protocol/gamma , https://api.llama.fi/protocol/steer-protocol , https://api.llama.fi/protocol/ichi
- [X2] DefiLlama Charm v2 (search snippet only): https://defillama.com/protocol/charm-finance-v2
- [X3] DefiLlama API, Bunni (partial read): https://api.llama.fi/protocol/bunni
