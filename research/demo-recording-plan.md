# Hurdle demo recording plan

The voiceover is in [voiceover.md](voiceover.md). This sheet maps its lines to the screen. Record the browser footage after the voice file is ready, then line up each screen change with the quoted cue. Keep the cursor slow and pause on each useful screen.

## Before recording

- Start at `https://hurdle-app.onrender.com/` in a clean browser window. Use a 16:9 view, hide unrelated tabs and wait for the vault list to finish loading.
- Open the v10 Floor page in a second tab: `https://hurdle-app.onrender.com/vaults/0x2d367e97f0eb50b2d584e491505dddd52a27be02`.
- Keep the firing transaction ready in another tab: `https://unichain-sepolia.blockscout.com/tx/0xd715847e7b58b78bba0ac208ec0fa2b80663560579ac9f388b60ca3f297207a7`.
- For the premium proof, keep the published v9 settle transaction ready as a fallback: `https://unichain-sepolia.blockscout.com/tx/0xb5449c4bfef4046a802c50b1db44b97c14ac10de9414151f4719a137f4440e9c`. It proves the premium flow; label it v9 if the page shows the version.
- Use the app's Back tab only to show the backing screen. The demo browser has no connected wallet, so do not try to submit or sign a transaction.

## Screen cues

| Voiceover cue | What to show |
|---|---|
| “Hi, I'm [your name], and this is Hurdle.” | Start on the app home page; hold still for two seconds. |
| “Two out of three active LPs…” through “we checked 2,151 real positions.” | Show the study chart from `research/trial-vs-bond/chart.png` as a short cutaway. Do not leave the live homepage's 86% headline visible during the 66% study claim; those are different measurements. |
| “So when a vault says ‘trust our curator’…” | Return to the home page, then move to the vault list. |
| “A curator has to put up their own money…” | Open **v10 Floor**. Hold on its name, backed label, deposits and bond. |
| “Every hour, the hook works out ‘par’…” | Keep the vault page open. Point to **You vs par**, then its chart legend and the **Par** line. |
| “If the curator falls behind par…” and “if the bond runs out…” | Show the firing transaction tab. Hold on the transaction result; do not imply this is the v10 demo vault. |
| “Curators earn a 20% performance fee…” through “moving at the right time.” | Return to v10 Floor. Show the position range and the You vs par chart; use a brief close-up of the range labels. |
| “This is live on Unichain Sepolia…” | Show the v10 Floor page and the Unichain Sepolia label in the site header. |
| “Anyone can back a curator…” | Click **Back** in the vault action tabs. Hold on the backer panel. Do not connect a wallet or send a transaction. |
| “So good curators attract more backing…” | Keep the backer panel visible, then return to the vault overview. |
| “Every hour the keeper settles…” | Open the prepared premium transaction. If using the v9 fallback, keep its version visible or add a small “v9 premium proof” label in editing. |
| “And here's a real firing…” | Show the firing transaction and its successful result. Keep it open as the backup tab too. |
| “On those 2,151 real positions…” | Show the study chart again. |
| “Par matches an independent calculation…” | Show the README proof section or a simple title card: “166 hourly settlements · max gap 0.00055 bp”. |
| “And we're upfront about what isn't solved yet…” | Show the README limits/research section briefly; don't leave any wallet prompt on screen. |
| “Hurdle: your curator beats doing nothing…” and “Thanks!” | Return to the app home page and hold the final frame for two seconds. |

## Editing notes

- Keep the original voice recording as the timing track. Cut screen footage to the spoken cues; leave short holds after page changes so the viewer can read.
- Record browser footage without microphone audio. Add the supplied voice recording over it, then trim the screen track to match.
- If a page or transaction result has changed, stop and re-check the claim before using that shot. Never show a wallet signature prompt or any private account details.
