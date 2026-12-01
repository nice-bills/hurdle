# Back a curator: design and deploy status

## Design choices
- **Vault address problem:** the vault needs its curator at construction. `BackedCurator`'s constructor calls the live `HurdleVaultFactory.create`, which makes `msg.sender` (the BackedCurator) the curator. It stores the returned vault as immutable and checks `vault.curator() == address(this)`. No CREATE2 prediction, no setter, no vault change. The vault is in the live factory's `isVault`, so the worker's indexer and keeper already follow it. `BackedCuratorFactory` just deploys these and keeps `isBacked`.
- **Carry detection:** carry = `vault.balanceOf(this) - returnedShares` beyond `carryShares` (last accounted). `bondShares` is a separate vault variable (locked), so it never shows up in the balance. A drop (the vault locks curator shares into the bond on a shortfall) lowers `carryShares`; claims are units of that pool, so every claim shrinks pro rata and claims <= assets by construction.
- **Pricing:** `tokens = amount * supply / vault.bondValue()` (rounds down). Unclaimed carry is not in the price: it is tracked per account by the accumulator, so including it would double count.
- **Payout:** the vault forbids its curator sending shares, so carry and redemptions go through `vault.withdraw` and are paid as token0 (or ETH) and token1.
- **Not built:** `backerAprBps()` (compute off chain), worker indexing of Backed events (backer count). No worker or keeper change is needed.

## Deploy (Unichain Sepolia 1301): DONE (Dec 1)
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
