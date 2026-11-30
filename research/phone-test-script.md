# Phone test script (screen record this)

Goal: walk every flow once on your phone while recording, so we can spot bugs.
Say out loud anything that looks wrong; I'll watch the video.

## The trick that fixes "MetaMask doesn't send me back"
Don't use Chrome. Open the site **inside MetaMask's own browser**. Then connecting and signing never leave the app.

## Before recording
1. Open the MetaMask app. Make sure you have a little Unichain Sepolia ETH (same wallet you used before).
2. Start the phone's screen recorder.

## Steps
1. **Open the app:** MetaMask → bottom "Explore"/browser tab → type `hurdle-app.onrender.com` → go.
2. **Home page:** wait for it to load. Scroll to the bottom slowly. Watch the hurdle race animation.
3. **Connect:** tap Connect → pick MetaMask → approve. If it asks to add or switch to Unichain Sepolia, approve.
4. **Swap page:** open the menu → Swap.
   - Tap "Mint 10,000 mUSDC (faucet)" → confirm.
   - Approve if asked → confirm.
   - Enter a small amount (e.g. 100) → Swap → confirm. Wait for the success message.
5. **Vaults page:** menu → Vaults. Look at the list. Open **Patient** (the native ETH one).
6. **Deposit** (only works in the first 5 minutes after each hourly settle; if it says unavailable, note the timer and move on):
   - Deposit tab → tap "use …" → Approve mUSDC if asked → Deposit → confirm.
7. **Withdraw:** Withdraw tab → tap "max" → Withdraw → confirm.
8. **Settle:** Settle tab. If the button is on, tap it → confirm. If off, just show the countdown.
9. **Replay page:** go back home → tap "Open the replay". Scroll through it.
10. **Docs page:** footer → Docs. Scroll.
11. **Dark mode:** toggle the theme once, scroll the home page again.
12. Stop recording and send me the video.

## Bonus (optional, 1 minute)
Do steps 1–3 again in **Chrome** instead, so we can see whether the new "Open in MetaMask" button shows up and works.
