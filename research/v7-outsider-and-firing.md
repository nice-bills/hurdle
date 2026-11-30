# v7 live proof: an outsider run and a firing

Date: 2026-11-29 to 2026-11-30 (UTC), Unichain Sepolia (1301), v7 factory `0xB4164bc332414dC3842A4D3752Af4218F094Fc30`. Explorer: Blockscout (`https://unichain-sepolia.blockscout.com/tx/<hash>`). Scripts: `app/worker/scripts/v7-outsider.ts`, `v7-reckless.ts`, `v7-live-lib.ts` (run unattended; every tx is also in `research/v7-live-txs.jsonl`).

## 1. Outsider run on v7

Who: a fresh throwaway wallet `0xb556e04c1BeC39cBaDDbfa2fC58cF68989304564` (key in `~/.config/hurdle/outsider.key`, mode 600, never printed or committed) and a second fresh address `0x43558397c0b0132021d84b125E5d3233291D799F`. Neither is the deployer or the curator. The deployer is the curator of all v7 vaults.

- Funding: deployer to outsider, 0.005 ETH: [`0x99ffcaa2…`](https://unichain-sepolia.blockscout.com/tx/0x99ffcaa20ba620b46174c435ae2593c4ce63d0ca08869f0a307b15f3fe0043d8). mWETH / mUSDC came from the public faucet (`mint`, called by the outsider itself).
- Inside the 300 s deposit window after a settle, per vault: the outsider deposited (native vaults with ETH as `msg.value`, ERC20 vaults with mWETH + mUSDC), then sent half its shares to the second address (ERC20 share transfer).
- After the next settle (the epoch rolled, so the deposit crystallized through a normal settle), both addresses withdrew everything. All withdrawals landed in the same pass because the script host was offline for a few hours (its network connection dropped); the shares simply stayed held across several settles.
- Native vaults were topped up by the curator: +0.0026 ETH each (and +1 mUSDC bond each, since capacity = bond / 2%). Each native vault now holds about 0.003 ETH plus 8.8 mUSDC (NAV about 17.3 mUSDC). That is what the budget allowed: the deployer had to stay above 0.025 ETH, so about 0.0122 ETH was spendable in total. It is not the 0.005 ETH each that was asked for.

| UTC | Step | Tx |
|---|---|---|
| 11-29 23:37:25 | outsider faucet mint mWETH | [`0xb3ed6c12…`](https://unichain-sepolia.blockscout.com/tx/0xb3ed6c12c599f215dd59afae262f16d4946d4b28b37d6ef39c2252831d611e34) |
| 11-29 23:37:30 | outsider approve native Patient | [`0x30c9b86b…`](https://unichain-sepolia.blockscout.com/tx/0x30c9b86b1dd7407430b6b3582306112452d3992883ff281010175f58e763bafc) |
| 11-29 23:37:36 | outsider approve native Chaser | [`0x2d29f073…`](https://unichain-sepolia.blockscout.com/tx/0x2d29f073f64a6d8ec3641902d977e933835ba26656373781387738fa5dec700e) |
| 11-29 23:37:41 | outsider approve ERC20 Patient | [`0x4f2db848…`](https://unichain-sepolia.blockscout.com/tx/0x4f2db848c205e58c9cac802ba1f3bf94ef117bea6a6205f639821779b1e1a60d) |
| 11-29 23:37:45 | outsider approve ERC20 Patient | [`0x07a64522…`](https://unichain-sepolia.blockscout.com/tx/0x07a6452252a7f608c96bc47f56e625b56b2f82f748aa70f5ef06d0a3464f1a89) |
| 11-29 23:37:50 | outsider approve ERC20 Chaser | [`0x810b0bcf…`](https://unichain-sepolia.blockscout.com/tx/0x810b0bcf6b9a0ed76ea9e026120f4f7f67fbee542c9305f5c96661a4c5ec9b57) |
| 11-29 23:37:55 | outsider approve ERC20 Chaser | [`0x17744118…`](https://unichain-sepolia.blockscout.com/tx/0x177441182ebb336722bf3187867735610157ac555f05e472f652c5651d8de7ca) |
| 11-29 23:38:02 | curator postBond native Patient (+1 mUSDC, raises capacity) | [`0x8495615f…`](https://unichain-sepolia.blockscout.com/tx/0x8495615f87ef161ef4e0d0db4692d8f9765db1bb11472e1a0ba26a431ccc588e) |
| 11-29 23:38:07 | curator postBond native Chaser (+1 mUSDC, raises capacity) | [`0x6add3b3a…`](https://unichain-sepolia.blockscout.com/tx/0x6add3b3ae20092c8158cad23701f49cc74196e25ea4bd1002d2159f436dd55a6) |
| 11-30 00:14:02 | outsider deposit ERC20 Patient (~0.049999999926008354 mWETH + 136.404082 mUSDC) | [`0xa4da79a6…`](https://unichain-sepolia.blockscout.com/tx/0xa4da79a6fc5bd114f9b53e4b07864c0d17527db81117f3ced5d54077e1504886) |
| 11-30 00:14:10 | outsider -> second address: gas money 0.0003 ETH | [`0xf97e0f3a…`](https://unichain-sepolia.blockscout.com/tx/0xf97e0f3ae03c536a3a7412bea13639b83cbfe25b676aca520fd8fa3e6e636ce5) |
| 11-30 00:14:16 | outsider transfers half its ERC20 Patient shares to the second address | [`0xd7bc684c…`](https://unichain-sepolia.blockscout.com/tx/0xd7bc684c5e8e2fcdc067761b18265d4510e8b2b5e8b467ac4f965bce5b73a983) |
| 11-30 00:14:48 | outsider deposit ERC20 Chaser (~0.049999999893282292 mWETH + 117.544152 mUSDC) | [`0xb0d7e4a8…`](https://unichain-sepolia.blockscout.com/tx/0xb0d7e4a88653e61c1c3ed9decb86ce2d0318f8df8b927b5cab2bf8ab086c010e) |
| 11-30 00:14:59 | outsider transfers half its ERC20 Chaser shares to the second address | [`0xf96979cd…`](https://unichain-sepolia.blockscout.com/tx/0xf96979cd8dd23c8a2978777a45749cd607fd398fb4d2d57829a54788dd1c9ee4) |
| 11-30 00:25:46 | curator deposit native Patient (~0.002599999966809696 ETH + 7.621389 mUSDC) | [`0x7decc5ab…`](https://unichain-sepolia.blockscout.com/tx/0x7decc5abe9b17747706e08a0405f4ab57f4056805b24e7e7526a4a9c59915efe) |
| 11-30 00:25:55 | outsider deposit native Patient (~0.00119999987802552 ETH + 3.517565 mUSDC) | [`0xc4751560…`](https://unichain-sepolia.blockscout.com/tx/0xc4751560c2d7d06a2ee64ea07b69b9641763ef6fa2aaf24e0e5a2c4e333a9fca) |
| 11-30 00:26:03 | outsider transfers half its native Patient shares to the second address | [`0x584e845c…`](https://unichain-sepolia.blockscout.com/tx/0x584e845ced7e34cb7ec08fa911c674fc0aab0c7cc94df8ac77b1e208ff5942ea) |
| 11-30 00:26:13 | curator deposit native Chaser (~0.002599999857927463 ETH + 7.566884 mUSDC) | [`0x19249b46…`](https://unichain-sepolia.blockscout.com/tx/0x19249b46d67018178a9c3945b0c9c762217b30a257e476dc0f87dbaf7ff0ecb1) |
| 11-30 00:26:23 | outsider deposit native Chaser (~0.001199999974634812 ETH + 3.49241 mUSDC) | [`0x8d12621b…`](https://unichain-sepolia.blockscout.com/tx/0x8d12621b2402a8b3d5085887b11e7757244fb50cc39c9a19389f9b63a1551e61) |
| 11-30 00:26:29 | outsider transfers half its native Chaser shares to the second address | [`0xa9d66be3…`](https://unichain-sepolia.blockscout.com/tx/0xa9d66be33de528af15836d291984cabca806bcad8568d1ebf04e7e798118cbbb) |
| 11-30 04:52:02 | outsider withdraws all native Patient shares after the next settle | [`0xe598cab7…`](https://unichain-sepolia.blockscout.com/tx/0xe598cab7971d4eabdfce5a916307b1dff5bf92526a140ff5f0bf86ff31f309a7) |
| 11-30 04:52:07 | second address withdraws all native Patient shares after the next settle | [`0x6f9f9460…`](https://unichain-sepolia.blockscout.com/tx/0x6f9f9460bbff5dd4c3dc139baeb80bf8f534bdc3db334c53e6a1f14c8a45d206) |
| 11-30 04:52:11 | outsider withdraws all native Chaser shares after the next settle | [`0xc3b89887…`](https://unichain-sepolia.blockscout.com/tx/0xc3b89887dc82915b9f42aa5954a9d47d414b90fd4018ac465712e7457d6eae41) |
| 11-30 04:52:18 | second address withdraws all native Chaser shares after the next settle | [`0xb3d3e797…`](https://unichain-sepolia.blockscout.com/tx/0xb3d3e79738d9ca5365d6ee701b490a4f0f9b323c85e800541310917d12d35eb0) |
| 11-30 04:52:23 | outsider withdraws all ERC20 Patient shares after the next settle | [`0xdb73ba25…`](https://unichain-sepolia.blockscout.com/tx/0xdb73ba25f828aab16ef6e2582162f4f48d915a2e8e6118152b69ba598f49619a) |
| 11-30 04:52:28 | second address withdraws all ERC20 Patient shares after the next settle | [`0xdfe88d3a…`](https://unichain-sepolia.blockscout.com/tx/0xdfe88d3ae179ca59c2cdd55ed56aa4e516b91626265e0ccbe6d80fe0cb403776) |
| 11-30 04:52:33 | outsider withdraws all ERC20 Chaser shares after the next settle | [`0x3f090fe7…`](https://unichain-sepolia.blockscout.com/tx/0x3f090fe7e64bd09c4e10360a4d0b5ad7b539ee79e02f9685a6399f718f2ce791) |
| 11-30 04:52:38 | second address withdraws all ERC20 Chaser shares after the next settle | [`0x2ef6aec7…`](https://unichain-sepolia.blockscout.com/tx/0x2ef6aec715aa0ea3a834fae97e12d74dc67db8c77a72ada44a00bb3af43a0a3b) |
| 11-30 04:52:43 | outsider returns leftover ETH to the deployer | [`0x847654e8…`](https://unichain-sepolia.blockscout.com/tx/0x847654e81bd32f1cb70a76b05a44ddd0043aa7c0bf0bde92ceda77ef0a51ad77) |
| 11-30 04:52:48 | second address returns leftover ETH to the deployer | [`0x7914dedd…`](https://unichain-sepolia.blockscout.com/tx/0x7914dedd1eff8072082bc62f750996f212746c0a50b4e81babb6723a2363ff63) |

Faucet mint txs, approvals and other housekeeping are on the outsider's address page: [outsider](https://unichain-sepolia.blockscout.com/address/0xb556e04c1BeC39cBaDDbfa2fC58cF68989304564).  Leftover ETH was swept back to the deployer (last two rows).

## 2. A firing on v7: Reckless

Vault: [`0xAB735ac15dC3A6b0bDeb852005AfD8eEB95A1D32`](https://unichain-sepolia.blockscout.com/address/0xAB735ac15dC3A6b0bDeb852005AfD8eEB95A1D32), created by the v7 factory. Config, like v6 Reckless: range +-100 ticks (about +-1%), bond 2.5% of NAV (floor 2%), carry 20%, epoch 1 h, native ETH / mUSDC.

Why its own pool: the keeper arbitrages the shared native and v6 pools back to a fixed target every 10 minutes, which undoes a scripted move before the settle, and a move on the shared native pool would also hit the live Patient and Chaser. So the script opened a third pool on the same v6 hook (native ETH / mUSDC, fee 3000, spacing 10, id `0x4633c6763f491be088a6b0be1f5db5903dcd18bf067af03cb377ea3acbbad313`) that no bot trades. The vault is tiny (0.00001 ETH) on purpose: the fire-time park swaps only inside a +-50 tick band around the 30-minute TWAP, so on a pool of 0.0015 ETH the vault has to be a small fraction of the depth or the park stalls (a 0.0001 ETH vault stalled in the rehearsal on an anvil fork).

Steps:
1. Pool initialize: [`0xe01d9e71…`](https://unichain-sepolia.blockscout.com/tx/0xe01d9e7163a88cc54ad831da682c0b8bdb1885a911819201d84abe0154f6f432); full-range depth and vault set-up below.
2. 15 minutes into the epoch the script bought ETH with mUSDC: spot -196802 to -196202 (+600 ticks, +6%), far outside the +-1% range.
3. At the 1 h epoch end the Render keeper (`0xC76a21f7B8EcBeeD051ACC6c73Be0AA6280aBFB7`, no script involved) settled the vault: [`0xd715847e…`](https://unichain-sepolia.blockscout.com/tx/0xd715847e7b58b78bba0ac208ec0fa2b80663560579ac9f388b60ca3f297207a7). It missed par (NAV 57,618 vs benchmark 59,160 units of mUSDC), the 1,435 bond paid it in full (`shortfallPaid` 1435), and `Fired` plus the first full-range park step came in the same tx.
4. The keeper then sent 28 more `rebalance(0,0)` park steps, about one per minute (blocks 69147337 to 69149074; first [`0x6f9f3ab0…`](https://unichain-sepolia.blockscout.com/tx/0x6f9f3ab006ef10921b42af4a548cf991a1bf8a445857cdb5980f8cca07e90be3), last [`0x2f18fdef…`](https://unichain-sepolia.blockscout.com/tx/0x2f18fdef2d5a054a88c0bd0329409ee322b0e29779eb0abdb8577f1e11ef36fa)), until the vault was parked full range with at most 2% idle. Later settles (keeper) all beat par (NAV 59,106 vs 59,105), for example [`0x189a506b…`](https://unichain-sepolia.blockscout.com/tx/0x189a506b71cb63aee73127c74d4bbfe98433a887076782c5c0561a00daabec69).
5. One epoch after the fire the curator called `reclaimBond`: [`0xa2b78f69…`](https://unichain-sepolia.blockscout.com/tx/0xa2b78f690a4845335f3f61d7a48238bbad7dcf98cce3437292e3d7666f45200a). It succeeded but returned 0 tokens, because the bond had been paid out entirely by the shortfall (bond 0, `BondReclaimed(0, 0)`). The reclaim path is proven, not a refund.

| UTC | Step | Tx |
|---|---|---|
| 11-29 23:37:25 | add full-range depth to the Reckless pool (0.0015 ETH + mUSDC) | [`0xbb29e228…`](https://unichain-sepolia.blockscout.com/tx/0xbb29e228b1a30501b22040da3e977391e5b9ba6feb8e3197432d5bccc54cb710) |
| 11-29 23:47:32 | factory.create: Reckless vault (v7 factory, carry 20%, min bond 2%, epoch 1h) | [`0x4f769246…`](https://unichain-sepolia.blockscout.com/tx/0x4f769246b00fae7ee34c8ad5348531c87bf167da99448642639ddf9c21fc4340) |
| 11-29 23:47:41 | approve vault | [`0x5dc2450a…`](https://unichain-sepolia.blockscout.com/tx/0x5dc2450ab3d9a03b7ee55e9c1cb776a1aa26125c9608ad1045f38f2f9c078654) |
| 11-29 23:47:46 | postBond (about 2.5% of NAV) | [`0x72d42045…`](https://unichain-sepolia.blockscout.com/tx/0x72d42045f392e958af406a2ae0ea4b5335da03d14421ac5a7b6f280b845a7972) |
| 11-29 23:47:59 | firstDeposit 0.00001 ETH (shares to the demo depositor) | [`0x66614d06…`](https://unichain-sepolia.blockscout.com/tx/0x66614d062e48c65b5f465f0228c9356ac5ba6b22fe37e0605cc76dc2c61d9cb1) |
| 11-29 23:48:08 | rebalance to [-196900, -196700] (about +-1%) | [`0xd9ddd792…`](https://unichain-sepolia.blockscout.com/tx/0xd9ddd79241d2b5435dd81cda83a46ad00f113db3a90f39f398c1448e0b9fbd58) |
| 11-30 00:03:05 | scripted swap: buy ETH with mUSDC, spot -196802 -> -196202 (out of the vault's range) | [`0x26d96628…`](https://unichain-sepolia.blockscout.com/tx/0x26d96628a7cb2ba53f648dad70719eb71e4f5ba0c51d2d2e0cc4476935ef5540) |
| 11-30 04:52:00 | reclaimBond (the fired curator takes back what is left of the bond) | [`0xa2b78f69…`](https://unichain-sepolia.blockscout.com/tx/0xa2b78f690a4845335f3f61d7a48238bbad7dcf98cce3437292e3d7666f45200a) |

Full event list of the vault (settle, fire, every park step) is in `research/v7-reckless-state.json`.

## 3. App and worker

- `app/shared/deployment-1301.json` `v7` block gained `recklessVault` and `recklessPoolId`; the web copy under `app/web/src/shared` was regenerated.
- Worker: the indexer follows the v7 factory, so the vault and its events are indexed; the indexer labels it "Reckless (native ETH, v7)"; the keeper's vault list includes it (that is how it was settled and parked). The curator bot's list (`v7Vaults()`) does not include it, so it stays unmanaged. The Render worker needs one redeploy to pick up the label and the explicit keeper entry (settling already worked through the DB list).
- Web: `app/web/src/lib/chain.ts` treats the Reckless pool as a native pool (ETH deposits as `msg.value`), maps its vault to its own pool for charts and names it. No visual change.

## Caveats

- Fund budget: curator top-ups are 0.0026 ETH per native vault, not 0.005.
- Reckless is a toy-sized vault (about 0.06 mUSDC) on its own thin pool; it proves the fire, park and reclaim path of the v7 code, not capital at risk.
- The bond was consumed, so `reclaimBond` paid nothing. A fired vault whose miss is smaller than the bond would get the remainder back.
