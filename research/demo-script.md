# Hurdle demo video script (about 3 minutes)

How to record: read the **SAY** lines in your own words. Stumbles are fine; I cut them out.
- Pause where you see "…".
- I'll record the **SCREEN** parts myself and sync them to your audio.
- Roughly 430 words, which is about 3 minutes at a relaxed pace.

---

## 1. The problem (0:00 to 0:25)
**SCREEN:** README top line, then the "66%" sentence highlighted.

**SAY:**
- Hi, I'm [name], and this is Hurdle.
- Here's the problem… two out of three active LPs on Uniswap ETH/USDC ended up *worse* than if they'd just done nothing. Full range, set and forget.
- We checked 2,151 real positions.
- So when a vault says "trust our curator"… on average, you shouldn't.

## 2. The idea (0:25 to 0:55)
**SCREEN:** a simple three-box picture: Depositor / Curator bond / Par line.

**SAY:**
- Hurdle flips that. A curator has to put up their own money, a bond, before they can manage yours.
- Every hour, the hook works out "par": what a passive full-range LP would have earned. It's exact, and it comes straight from the pool's own numbers, with no outside oracle.
- If the curator falls behind par… the bond pays you the difference. That same hour.
- And if the bond runs out, the curator is fired on chain, automatically, and your money goes back to passive.

## 3. Curators only get paid for skill (0:55 to 1:25)
**SCREEN:** vault page, the carry / hurdle numbers.

**SAY:**
- Curators earn a 20% performance fee… but only on returns above two bars.
- The first bar is par. The second is what their own range would've earned if they'd just left it alone.
- That second bar matters. It means you can't get paid for just squeezing into a narrow range and getting lucky… that's leverage, not skill.
- You only get paid for actually moving at the right time.

## 4. Live demo (1:25 to 2:20)
**SCREEN:** hurdle-app.onrender.com, then Vaults, then "v10 Floor".

**SAY:**
- This is live on Unichain Sepolia.
- Here's our demo vault. You can see par, the bond, and the curator's position.
- [click Back] Anyone can back a curator they believe in. You add to their bond, you get a token, and you share in their fees… but you also take the first hit if they lose.
- So good curators attract more backing. A bigger bond means they can manage more money. It's a market for curator skill.
- [show settle tx] Every hour the keeper settles. Here's the depositor premium flowing into the bond.
- [show firing tx on Blockscout] And here's a real firing: a curator missed par, the whole bond paid out, and the vault parked itself full range.

## 5. Proof (2:20 to 2:50)
**SCREEN:** README Evidence chart, then the claim → test table.

**SAY:**
- On those 2,151 real positions, depositors ended below par 54% of the time. With a Hurdle bond… that drops to about 4%.
- Par matches an independent calculation to within a thousandth of a basis point, across 166 real hourly settlements.
- And we're upfront about what isn't solved yet: a wash attack, where someone trades with themselves, is sized in the repo, and it only works against an idle vault.

## 6. Close (2:50 to 3:00)
**SCREEN:** README top line plus the app URL.

**SAY:**
- Hurdle: your curator beats doing nothing… or pays you the difference.
- Thanks!

---

## Live Demo Day version (Dec 11)
- Use the same six beats.
- Do the "Back" click live, and keep the firing tx open in a tab as a backup.
