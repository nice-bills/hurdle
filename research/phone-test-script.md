# Phone test script (screen record this)

Goal: walk every flow once on your phone in **Safari (iPhone)** while recording, so we can spot bugs.
Say out loud anything that looks wrong; I'll watch the video.

## Why the Demo wallet
Safari cannot talk to the MetaMask app without jumping to it. The **Demo wallet** is a testnet-only throwaway wallet that lives in the page: connecting and signing never leave Safari. It gets a tiny gas top-up automatically. Never put real funds in it.

## Before recording
1. Open Safari on the iPhone. Do not use Private Browsing (it blocks the wallet key storage). Start the screen recorder.

## Main path (Demo wallet)
1. **Open the app:** Safari → `hurdle-app.onrender.com`.
2. **Home page:** wait for it to load. Scroll to the bottom slowly. Watch the hurdle race animation.
3. **Connect:** tap Connect → **Demo wallet (testnet only)**. No app switch. A bar appears: "Demo wallet", then "Getting a little testnet ETH for gas…" then "Gas received".
4. **Swap page:** menu → Swap.
   - Tap "Mint 10,000 mUSDC (faucet)". It signs instantly.
   - Approve if asked (once only), then enter a small amount (e.g. 100) → Swap. Wait for the success message.
5. **Vaults page:** menu → Vaults. Open **Patient (ETH)** (the native ETH one).
6. **Deposit** (only works in the first 5 minutes after each hourly settle; if unavailable, note the timer and move on):
   - Deposit tab → tap "use …" → Approve if asked → Deposit.
7. **Withdraw:** Withdraw tab → "max" → Withdraw.
8. **Settle:** Settle tab. If the button is on, tap it. If off, show the countdown.
9. **Replay page:** home → "Open the replay". Scroll through it.
10. **Docs page:** footer → Docs. Scroll.
11. **Dark mode:** toggle the theme once, scroll the home page again.
12. **Demo bar:** (Safari may erase site storage after about 7 days idle, so export the key if you want to keep the wallet.) tap "Export key" (shows the key, tap Hide). Tap "Reset" only at the very end: it deletes the wallet.
13. Stop recording and send me the video.

## Optional: MetaMask in Safari
Only if you want to test a real wallet. Expect app switches: connecting and every signature open the MetaMask app and you come back to Safari by hand. On iOS MetaMask does not return you automatically.
1. Connect → MetaMask → approve in the app, switch back to Safari.
2. If it asks to add or switch to Unichain Sepolia, approve.
3. Do the Swap steps above. Approvals are one-time (max allowance), so each flow needs at most one approve plus one action.
Say how many times you had to switch apps per step.
