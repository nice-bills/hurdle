# Back a curator: design and deploy status

## Design choices
- **Vault address problem:** the vault needs its curator at construction. `BackedCurator`'s constructor calls the live `HurdleVaultFactory.create`, which makes `msg.sender` (the BackedCurator) the curator. It stores the returned vault as immutable and checks `vault.curator() == address(this)`. No CREATE2 prediction, no setter, no vault change. The vault is in the live factory's `isVault`, so the worker's indexer and keeper already follow it. `BackedCuratorFactory` just deploys these and keeps `isBacked`.
- **Carry detection:** carry = `vault.balanceOf(this) - returnedShares` beyond `carryShares` (last accounted). `bondShares` is a separate vault variable (locked), so it never shows up in the balance. A drop (the vault locks curator shares into the bond on a shortfall) lowers `carryShares`; claims are units of that pool, so every claim shrinks pro rata and claims <= assets by construction.
- **Pricing:** `tokens = amount * supply / vault.bondValue()` (rounds down). Unclaimed carry is not in the price: it is tracked per account by the accumulator, so including it would double count.
- **Payout:** the vault forbids its curator sending shares, so carry and redemptions go through `vault.withdraw` and are paid as token0 (or ETH) and token1.
- **Not built:** `backerAprBps()` (compute off chain), worker indexing of Backed events (backer count). No worker or keeper change is needed.

## Deploy v8 (current): DONE (Dec 1)
`BackedCuratorFactory` takes the vault factory as a constructor arg (`vaultFactory`, immutable), so v8 needed no contract change: `script/DeployBacked.s.sol` now passes the v8 factory `0xB356Fdf6…38CA` and writes `script/out/deploy-1301-backed-v8.json`. The app detects backed vaults by `curator.vault() == vault`, which works for both generations. `app/shared/deployment-1301.json`: `backed` is v8, `backedV7` is the old one.
| Contract | Address |
|---|---|
| BackedCuratorFactory (v8) | [0x3091734b888B41D80781919a6d914a288FaB39ED](https://unichain-sepolia.blockscout.com/address/0x3091734b888B41D80781919a6d914a288FaB39ED) |
| BackedCurator (hBACK) | [0x7e7cC19AEe458498FC022518b1F7D8137d5CDED3](https://unichain-sepolia.blockscout.com/address/0x7e7cC19AEe458498FC022518b1F7D8137d5CDED3) |
| Backed vault (v8) | [0x2E2e92cc0902FC092DBf6b7F4db091196Ad1480F](https://unichain-sepolia.blockscout.com/address/0x2E2e92cc0902FC092DBf6b7F4db091196Ad1480F) |

On chain: `v8.isVault(vault)` true, `vault.curator() == BackedCurator`, `hBACK.totalSupply() == 150e6` (backer 1 operator 100, backer 2 `0x56a4629f792F0765340e0e805b136bcE4E045596` 50).

| Step | Tx |
|---|---|
| Deploy BackedCuratorFactory | [0x683ef3a0…](https://unichain-sepolia.blockscout.com/tx/0x683ef3a06f761e62cd399a89811468c83cad65b709496ab93a5bcf4114f61f3e) |
| Create backed vault (via the v8 factory) | [0xba029f72…](https://unichain-sepolia.blockscout.com/tx/0xba029f7260e245636711aea0f1c11db7becacf3aefd5903e8131fe8e7a213d6d) |
| Backer 1 backs 100 mUSDC | [0xa682d6bb…](https://unichain-sepolia.blockscout.com/tx/0xa682d6bb699c74782ed9151849dc5ef4c9b74d32b4754d061969b6a5a71e79a8) |
| Operator first deposit | [0xf0520f80…](https://unichain-sepolia.blockscout.com/tx/0xf0520f80fe4117ca48edc25526754246c726c70b2f2e076f4767cf0b3b06b15a) |
| Operator rebalance | [0x14b2b126…](https://unichain-sepolia.blockscout.com/tx/0x14b2b1262820e0b97edf87564de0fd07c9e7a7067ffd73eb39a6f4dd051ee7c7) |
| Fund second backer (gas) | [0x31a83ea7…](https://unichain-sepolia.blockscout.com/tx/0x31a83ea7731af0def98e1e46a8540e8a62309687328527e63f3a9f99d06a4541) |
| Backer 2 backs 50 mUSDC | [0xbad00b97…](https://unichain-sepolia.blockscout.com/tx/0xbad00b97ef161c443499f6e969aadc93c0aaf2baea4616f5261da6e728daac06) |

## Deploy v7 (Unichain Sepolia 1301): DONE (Dec 1), kept as `backedV7`
| Contract | Address |
|---|---|
| BackedCuratorFactory | [0x9a2DCf1Ff8ed30c57C54502cAC81c065D2c4a1Da](https://unichain-sepolia.blockscout.com/address/0x9a2DCf1Ff8ed30c57C54502cAC81c065D2c4a1Da) |
| BackedCurator (hBACK) | [0xCf002c396153368760345b5E698b5671d902c373](https://unichain-sepolia.blockscout.com/address/0xCf002c396153368760345b5E698b5671d902c373) |
| Backed vault | [0x46E6929b436c1d1f686b24A3673c6B99473dA5E0](https://unichain-sepolia.blockscout.com/address/0x46E6929b436c1d1f686b24A3673c6B99473dA5E0) |

On chain after phase 2: `vault.curator() == BackedCurator`, `vault.bond() == 150 mUSDC`, `hBACK.totalSupply() == 150e6` (backer 1: 100, backer 2 `0x56a4629f792F0765340e0e805b136bcE4E045596`: 50).

| Step | Tx |
|---|---|
| Deploy BackedCuratorFactory | [0xb7f8b2e6…](https://unichain-sepolia.blockscout.com/tx/0xb7f8b2e6d230b81c3adf7535ee9ab3bbb3452ca0cc3030b38911cd239c9e5f65) |
| Create backed vault (BackedCurator becomes curator via the v7 factory) | [0x85b1b80e…](https://unichain-sepolia.blockscout.com/tx/0x85b1b80e0ab05c59eb23a22b70e8a1e1e6dd2b39fe0b7ae3ad2ee32f5f3ce471) |
| Backer 1 (operator) backs 100 mUSDC | [0x26a1de49…](https://unichain-sepolia.blockscout.com/tx/0x26a1de49b97ee652ea9af090494ec262ca1395233c09aab10c55e504c8a5f403) |
| Operator first deposit | [0xd9d1fcc2…](https://unichain-sepolia.blockscout.com/tx/0xd9d1fcc234bab86a1c745c823997c0aa5bf27f840d068af53566bb3f3451ca69) |
| Operator rebalance ±950 ticks | [0x3d5952c2…](https://unichain-sepolia.blockscout.com/tx/0x3d5952c2b86b3917b9f9a6d94623c91bca3f3325ae7b6e07a257b5ea73346341) |
| Fund second backer (gas) | [0x9e6c9d70…](https://unichain-sepolia.blockscout.com/tx/0x9e6c9d704f66c967f0d43399ff7228a905198d8be2cd462138bef7881acd31f9) |
| Backer 2 backs 50 mUSDC | [0x09d5cbe6…](https://unichain-sepolia.blockscout.com/tx/0x09d5cbe61a0e8c2d5259e0b053ec0a86ef6d5f17a5bcae79d6bab089d1c641d3) |
| Keeper settlement (first epoch, 3600 s) | pending |
