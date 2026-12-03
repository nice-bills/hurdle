# Hurdle voiceover

Read the five beats in order. Pause at each blank line. Keep it conversational; if you stumble, repeat the sentence and carry on. About three minutes at a relaxed pace.

---

## 1. Stop

Passing a curator's 30-minute trial sounds reassuring. But in our replay, 54% of LPs who followed a passing trial still ended below a passive full-range position.

So here's the question: what if a curator had to pay you when their strategy underperformed?

I'm [your name], and this is Hurdle.

## 2. Stay

Hurdle puts a curator's own bond behind the answer.

Every hour, the hook calculates “par”: what a passive, full-range LP would have earned. It uses the pool's own price and fee data, with no outside price oracle.

If the curator falls below par, the bond pays the shortfall. If the bond runs out, the curator is fired on chain and the vault returns to passive full-range liquidity.

But how do you stop a curator getting paid just for taking a bigger bet?

## 3. Feel

That matters if you're the depositor. You want someone managing your liquidity to earn their fee by making good decisions, not by squeezing into a narrow range and getting lucky.

So Hurdle has two bars. A curator earns 20% carry only on returns above par and above what their own range would have earned if left alone. The second bar filters out leverage; the curator has to add value by moving at the right time.

Anyone can back a curator's bond. Backers receive a token and share in carry, but take the first loss if the curator underperforms. Strong curators can attract more backing and manage more capital.

## 4. Finish

This is live on Unichain Sepolia. Here's the v10 demo vault: its deposits, bond, performance against par, and current position.

The keeper settles each hour. Here's a recorded settlement showing the depositor premium going into the bond.

And here's a real firing: a curator missed par, the bond paid the shortfall, and the vault was moved back to full range. That's the promise working on chain.

We tested this on 1,644 real ETH/USDC positions. Without protection, 53% of depositors ended below par. With a 5% Hurdle bond, that fell to about 4%.

Par also matched an independent calculation within 0.001 basis points across 166 hourly settlements.

We're clear about a remaining limit: the wash-attack research found a profitable case only against an idle vault. The details and limits are in the repo.

## 5. Send

Hurdle: your curator beats doing nothing, or pays you the difference.

That's a simple idea to remember, and one you can check on chain. Thanks.
