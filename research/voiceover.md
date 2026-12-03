# Hurdle voiceover (read this out loud)

Read straight through, like you're telling a friend. Pause at each blank line. If you stumble, just repeat the sentence and keep going. About 2.5 to 3 minutes.

---

Two thirds of the money people actively manage on Uniswap would have done better doing nothing.

We checked. 2,151 real ETH/USDC positions. Two thirds of that money ended up worse than just spreading it across the full range and walking away.

So you think: fine, I'll test the manager first. Give them a trial. See if they're any good.

But we tried that too. Managers who passed the trial still left their depositors behind more than half the time.

So how do you trust someone with your money, when their track record tells you nothing?

I'm [your name], and this is Hurdle. And the answer is: you don't trust them. You make them pay. Stick around, because at the end I'll show you a manager getting fired by the code itself.

Picture it. You put ten thousand dollars into a vault. A curator runs it for you.

But before they can touch your money, they have to lock up their own. A bond.

Every hour, the hook asks one question: did you beat doing nothing? It works that out from the pool's own numbers. No outside price feed. Nobody to bribe.

If they fell short, their bond pays you the difference. That same hour. You don't have to do anything.

But what if they keep losing? Then the bond runs out, the code fires them, and your money goes back to safe, boring, full range.

And they can't get paid for luck. Their 20% cut only counts on gains above doing nothing, and above what their own range would have made if they'd just sat still. So a big lucky bet earns them nothing extra.

Therefore, curators become a market. Anyone can back a curator they believe in. You add to their bond, you share their fees, and you take the first hit if they're wrong.

This is live on Unichain Sepolia. Here's a vault. There's its bond, and the line it has to beat every hour.

And here it is settling, every hour. Depositors pay a small premium into the bond, so backers earn a yield for taking the risk.

And remember that manager I said you'd see get fired? Here it is. A real transaction. They missed the line, their bond paid out, and the vault put itself back at full range. No vote. No admin. Just the code.

Now go back to those trial-passing managers who left people behind more than half the time. With a Hurdle bond, that drops to about four percent.

And that "doing nothing" line isn't an estimate. It matches an independent calculation to a thousandth of a basis point, across 166 real hourly settlements.

One honest limit. Someone trading with themselves can drain a bond, but only from a vault that's sitting idle. A curator who stays in range shuts that down. It's all written up in the repo.

So here's the whole thing in one line.

Your curator beats doing nothing, or pays you the difference.

That's Hurdle. Thanks.

---

<details>
<summary>Why it's written this way (the five beats from the tweet)</summary>

- **Stop:** opens on a surprising number about the viewer's money, not on the product.
- **Stay:** asks "how do you trust them?" and promises a firing at the end, which keeps people watching.
- **Feel:** "you put ten thousand dollars in", so viewers can picture it. Each beat links to the next with "but" or "therefore".
- **Finish:** pays off every setup. The promised firing is shown, the trial number comes back as 54% → 4%, and the "doing nothing" line is proven.
- **Send:** a one-line takeaway people can repeat to a friend.

All the numbers come from the README: 66% of capital (2,151 positions), 54.1% → 4.3% under a 5% bond, 0.001 bp across 166 settlements, and the wash limit.
</details>
