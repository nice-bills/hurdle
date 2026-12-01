# Phone test 17:07–17:16 UTC (session xcsnii, iPhone Safari, MetaMask)

## Wallet
1. **The "MetaMask WC" button does nothing.** The user tapped it about 15 times (17:06:47–17:07:06). It never deep-linked, and wagmi stayed in "connecting". Each tap added a WalletConnect proposal listener: we got a MaxListenersExceeded warning, then about 10 "Proposal expired" unhandled rejections at 17:11–17:12. The plain "WalletConnect" option (Reown modal → Open in MetaMask) does work.
2. **The WalletConnect session starts on chain 1.** Right after connecting, the app calls `wallet_switchEthereumChain` with `chainId: "1"` twice (17:07:23). That is a bad, non-hex value, and the request goes the wrong way. The wrong-network bar showed until the user tapped Switch network. Later there is also a `chainId: "515"` call, missing its 0x prefix (17:07:59).
3. **Every transaction shows MetaMask's "High-risk request — we suggest you reject" alert** (swap, withdraw, reclaim). The user has to tick "I acknowledge" and then Confirm. MetaMask marks the request as "Request from ⚠ External app". The likely cause is the onrender.com domain reputation; unverified contracts may add to it. This is the main reason it feels slow.
4. **Round trip per transaction:** 10–20 s, made up of the MetaMask switch, the alert, confirm, and the manual swipe back to Safari. Mint took 11 s, withdraw 10 s, reclaim 12 s and swap 20 s.
5. **Create vault failed.** The `eth_sendTransaction` to the factory (0xC39f…74A3) was sent at 17:15:13. MetaMask opened its home screen with **no request** and stayed there for about 25 s. No result was ever logged, and the card stuck at "Waiting for your wallet…". The other transactions in the same session did arrive. Possible causes: the stale proposal listeners from item 1, the request size or gas estimate, or a WalletConnect relay drop.

## UI
6. **The home hero card shows "0 cleared · 0 paid by bond" and +0.43 pts.** On an earlier load in the same video it showed "14 cleared". The data is inconsistent or flaky; zeros may be getting rendered as real values while loading.
7. **The vault list card "Reckless (ETH, v7)" has blank "You vs par" and Deposits values.**
8. **The number tickers look garbled while animating** ("$_666", a stacked "+1.34"). This is minor.

## Worked
Swap, mint, withdraw, reclaim bond, the vault pages, replay, docs and dark mode all worked. The new progress card worked too.
