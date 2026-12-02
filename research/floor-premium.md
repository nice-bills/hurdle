# Floor premium (v9)

## What it is

Each v9 vault has `premiumBps` (0 to 500, i.e. at most 5%/yr), fixed at creation. At every settlement, after the shortfall check, depositors pay `P = depositorValue * premiumBps * elapsed / (10_000 * year)` into the bond. Nothing is charged once the vault has fired.

Accounting: depositor shares are diluted by minting bond shares. The curator's own free shares are lifted by the same factor (`premiumLift`), so the curator pays nothing. Depositor value falls by exactly `P`; the bond's value rises by exactly `P`. The 100% shortfall-versus-par promise is unchanged, and the premium is never paid back as a shortfall (the invariant suite checks it).

## Break-even table

`research/floor-premium/price.py` replays 1,644 real Uniswap v3 ETH/USDC 0.05% positions (each is one curator strategy) for 7 days with hourly settlements and the real shortfall rules, then adds the premium. Result: the premium needed for the bond to stop shrinking.

| Bond | Mean bond change, no premium | Break-even, average curator | Break-even, median curator | Break-even, 75th-percentile curator |
|---|---|---|---|---|
| 2% | -37% of the bond | 158%/yr | 159%/yr | 11.2%/yr |
| 5% | -20% | 173%/yr | 141%/yr | 10.3%/yr |
| 10% | -11% | 174%/yr | 141%/yr | 10.3%/yr |

Bond change is the share of the bond lost over 7 days. The 5%/yr cap is far below every break-even. At the cap, the share of curators whose bond does not shrink only rises from 12% to 22% (5% bond) or 21% (2% bond).

| Premium | 2% bond: mean / median change | share of bonds not shrinking | premium as % of bond per week |
|---|---|---|---|
| 0 | -37.2% / -18.1% | 11.7% | 0 |
| 3%/yr | -36.5% / -16.8% | 19.0% | 2.9% |
| 5%/yr | -36.1% / -16.7% | 20.8% | 4.8% |

(5% and 10% bonds: see `research/floor-premium/results.json`.)

## Honest conclusion

- The premium cannot make an average curator whole. Average and median curators lose money to the bond at any rate the cap allows: break-even is 140 to 175%/yr against a 5%/yr cap. A larger premium would charge depositors more than they could lose.
- It helps only the better curators: the 75th-percentile curator breaks even near 10%/yr, still above the cap. At 5%/yr the 90th-percentile bond change is +0.2% to +0.7% of the bond over 7 days.
- So the premium is a floor payment that makes backing a vault modestly positive-sum when the curator is good. It is not insurance pricing.

## App default

The default is **2%/yr (200 bps)**. It costs depositors 2%/yr, which is in the range of a normal vault fee; it is 40% of the cap, so backers see a real yield (premium plus carry) without the headline being a figure the data cannot support. The curator can lower it to 0 or raise it to 5%. The app shows the premium as a cost to depositors and does not describe it as covering the bond's expected loss.
