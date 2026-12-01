# UI declutter: what the best apps do, and what we cut

## What I found
- Hookathon winners (UHI cohorts, Unichain Infinite waves: Rehypothecation Hook, Cork, EigenBets, Dynamic Shield…) win on the hook and a short demo. Almost none ship a polished app. So the bar to beat is real apps, not hookathon UIs.
- The reference for "curated vault" UX is Morpho's vault page (app.morpho.org):
  - Header: 3 numbers only (Total deposits, Liquidity, APY).
  - Deposit panel: 2 tabs (Deposit / Withdraw), one amount field with MAX, APY, projected earnings, one button. **No helper text.**
  - Everything else (allocation, performance, risk, activity) sits below in collapsible sections; the risk text lives there, not in the action panel.
- Uniswap swap: one card, two fields, one button. Details (price impact, fee, route) hide behind a single expandable row.

## Rules for Hurdle
1. One number per card that matters; everything else behind a "Details" toggle.
2. No sentence explains a control that is obvious (e.g. "Settlement period. Deposits open for the first 5 minutes of each.").
3. No raw internals in main view: tick numbers, `factory.create(...)` code line, TWAP gate table, "aligned to spacing 10". Move them into "Advanced".
4. Errors and warnings only when they apply (e.g. no "Over capacity: 0 more shares" on a vault that hasn't started).
5. Footer/legal/explanations go into one "How it works" section or the Docs page.

## Concrete cuts (from the phone screenshots)
- Create wizard: remove the code line, the per-field subtitles, and the "What you are signing up for" block (make it a one-line link to Docs). Step 3: one button "Deposit" that runs approve → deposit.
- Deploy range: keep presets + price bar + button. Hide ticks, TWAP gate table and the idle-revert checkbox under "Advanced".
- Vault page deposit tab: keep amount, "You pay", balance, button. Hide "Max with 1% slack", "Value at NAV". Show window/capacity notes only when they block you.
- Vaults list: drop the "Earlier deployment (v4/v5)" sections from the main list (move to a "Past vaults" link).
- Swap: hide the PoolSwapTest/tick-spacing footer line.

## Vault names
Vaults have no name onchain (only an address). Option: let the curator set a display name, stored by our worker and shown in lists. Small job; no contract change.
