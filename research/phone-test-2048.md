# Phone test 20:47–20:51 UTC (session 0t3h65, iPhone Safari, WalletConnect → MetaMask)

## 1. Swap fails: MetaMask is on Ethereum mainnet, our "switch" never reaches it (WALLET, blocker)
- After connect, MetaMask's WC session reports chain 0x1. Each time MetaMask comes back it re-emits chainChanged 0x1 (20:48:55, 20:49:48 — 6+ times).
- Our `wallet_switchEthereumChain` 0x515 returns ok in 1–5 ms (20:48:09, 20:48:59, 20:49:06, 20:49:50). That is too fast to have gone to the phone: UniversalProvider only switched its local default chain.
- The swap `eth_sendTransaction` then goes to eip155:1301, which MetaMask's session does not cover:
  - 20:48:11 → `-32602 unknown account`
  - 20:49:08 → `-32601 method is not available` (card showed "Invalid parameters…", IMG_1130)
- Fix needed: the switch must really be sent to MetaMask (signer request on the session's current chain, then `wallet_addEthereumChain` on 4902), then wait for a session_update that includes eip155:1301 before sending the tx. Before every eth_sendTransaction, check the session's accounts include `eip155:1301:<addr>`; if not, run the real switch first. Never "fake" success locally.

## 2. Tx card disappears when you change tab (UI)
- Swap was at "Checking the transaction 0:31" (IMG_1131). User switched pages; on return the card was gone. The tx state lives in the page component.
- Fix: keep in-flight tx state in a global store (app-level), show it again on return, plus a small "1 transaction in progress" pill in the nav while on other pages.

## 3. "Checking" stuck 31 s (UI + network)
- 20:50:04–20:50:49: every RPC call to sepolia.unichain.org aborted after 10 s, then every fetch (our own /api, page loads) failed with "Load failed". The phone's status bar shows weak/no signal (`!`). So the network dropped — not our server.
- Fixes: (a) the Check step (simulate) gets a 12 s cap, then fails with "Network is slow or offline — tap to retry"; (b) a global offline/slow-network banner when several fetches fail in a row (and `navigator.onLine` false); (c) the vaults error text should say "Can't reach the network" instead of "RPC may be rate limiting" when everything fails.

## Logs
/tmp scratch copy: logs-2050.txt (session 0t3h65)

## Later test 02:16–02:25 UTC (session 44tvl7) — queued, do not push while user tests
4. Create wizard step 3: approve and deposit are separate taps. The user approved mWETH, saw a green "Confirmed" card and thought the deposit was done. The "Deposit and start the vault" button sat above the card, off screen, so step 4 stayed grey. Fix: one button that chains approve(s) → firstDeposit, and the card title says "Step 1 of 2: approve" etc.
5. 02:17:05: approve mUSDC hit "MetaMask lost this connection" (stale session cleanup worked). Reconnecting then took about 80 s (02:17:28–02:18:42), with several connecting→disconnected loops. Look at why the connect modal attempts failed (check the WC pairing and the deep-link return).
