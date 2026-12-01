# Back a curator: design and deploy status

## Design choices
- **Vault address problem:** the vault needs its curator at construction. `BackedCurator`'s constructor calls the live `HurdleVaultFactory.create`, which makes `msg.sender` (the BackedCurator) the curator. It stores the returned vault as immutable and checks `vault.curator() == address(this)`. No CREATE2 prediction, no setter, no vault change. The vault is in the live factory's `isVault`, so the worker's indexer and keeper already follow it. `BackedCuratorFactory` just deploys these and keeps `isBacked`.
- **Carry detection:** carry = `vault.balanceOf(this) - returnedShares` beyond `carryShares` (last accounted). `bondShares` is a separate vault variable (locked), so it never shows up in the balance. A drop (the vault locks curator shares into the bond on a shortfall) lowers `carryShares`; claims are units of that pool, so every claim shrinks pro rata and claims <= assets by construction.
- **Pricing:** `tokens = amount * supply / vault.bondValue()` (rounds down). Unclaimed carry is not in the price: it is tracked per account by the accumulator, so including it would double count.
- **Payout:** the vault forbids its curator sending shares, so carry and redemptions go through `vault.withdraw` and are paid as token0 (or ETH) and token1.
- **Not built:** `backerAprBps()` (compute off chain), worker indexing of Backed events (backer count). No worker or keeper change is needed.

## Deploy (Unichain Sepolia 1301): NOT DONE
No deployer key was available in the agent environment (`PRIVATE_KEY` is not set and no keystore exists), so nothing was broadcast. `script/DeployBacked.s.sol` was rehearsed on an anvil fork of 1301 with the public anvil key: phase 1 and phase 2 both succeed (factory, vault created through the v7 factory, two backers, first deposit, rebalance).

To deploy, from the repo root with the usual env key (never printed):
```sh
export PATH=$HOME/.foundry/bin:$PATH
FOUNDRY_CONFIG=script/foundry.deploy.toml PHASE=1 forge script script/DeployBacked.s.sol --rpc-url https://sepolia.unichain.org --broadcast
FOUNDRY_CONFIG=script/foundry.deploy.toml PHASE=2 forge script script/DeployBacked.s.sol --rpc-url https://sepolia.unichain.org --broadcast
```
Then add `"backed": {"factory", "backedCurator", "vault", "startBlock"}` from `script/out/deploy-1301-backed.json` to `app/shared/deployment-1301.json` (the create option appears once `backed.factory` is set), wait for the keeper's settlement (epoch 3600 s) and record each tx with its Blockscout link here.
