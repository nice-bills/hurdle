# Voiceover (read this out loud, nothing else)

Read it top to bottom. Pause for a breath at each blank line. Mistakes are fine; just repeat the sentence and keep going.

---

Hi, I'm [your name], and this is Hurdle.

Here's the problem. Two out of three active LPs on Uniswap ETH/USDC ended up worse than if they'd just done nothing. Full range, set and forget. We checked 2,151 real positions.

So when a vault says "trust our curator"... on average, you shouldn't.

Hurdle flips that. A curator has to put up their own money, a bond, before they can manage yours.

Every hour, the hook works out "par". That's what a passive full-range LP would have earned. It's exact, and it comes straight from the pool's own numbers, with no outside oracle.

If the curator falls behind par, the bond pays you the difference. That same hour.

And if the bond runs out, the curator is fired on chain, automatically, and your money goes back to passive.

Curators earn a 20% performance fee, but only on returns above two bars. The first bar is par. The second is what their own range would have earned if they'd just left it alone.

That second bar matters. You can't get paid for squeezing into a narrow range and getting lucky. That's leverage, not skill. You only get paid for actually moving at the right time.

This is live on Unichain Sepolia. Here's our demo vault. You can see par, the bond, and the curator's position.

Anyone can back a curator they believe in. You add to their bond, you get a token, and you share in their fees. But you also take the first hit if they lose.

So good curators attract more backing. A bigger bond means they can manage more money. It's a market for curator skill.

Every hour the keeper settles. Here's the depositor premium flowing into the bond.

And here's a real firing. A curator missed par, the whole bond paid out, and the vault parked itself back at full range.

Now the proof. On those 2,151 real positions, depositors ended below par 54% of the time. With a Hurdle bond, that drops to about 4%.

Par matches an independent calculation to within a thousandth of a basis point, across 166 real hourly settlements.

And we're upfront about what isn't solved yet. A wash attack, where someone trades with themselves, is sized in the repo, and it only works against an idle vault.

Hurdle. Your curator beats doing nothing, or pays you the difference.

Thanks!
