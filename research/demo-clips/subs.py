# Subtitles: script text, timed from the voice transcript (vo/tx.json)
import json
C=[(0.00,"Two thirds of the money people actively manage on Uniswap\\Nwould have done better doing nothing."),
(6.76,"We checked. 2,151 real ETH/USDC positions."),
(12.42,"Two thirds of that money ended up worse than just\\Nspreading it across the full range and walking away."),
(18.68,"So you think: fine, I'll test the manager first.\\NGive them a trial. See if they're any good."),
(25.88,"But we tried that too."),
(28.70,"Managers who passed the trial still left their depositors\\Nbehind more than half the time."),
(34.84,"So how do you trust someone with your money,\\Nwhen their track record tells you nothing?"),
(40.92,"I'm Williams, and this is Hurdle."),
(43.44,"And the answer is: you don't trust them.\\NYou make them pay."),
(48.54,"Stick around, because at the end I'll show you\\Na manager getting fired by the code itself."),
(54.48,"Picture it. You put $10,000 into a vault.\\NA curator runs it for you."),
(62.08,"But before they can touch your money,\\Nthey have to lock up their own. A bond."),
(67.80,"Every hour, the hook asks one question:"),
(71.78,"Did you beat doing nothing?"),
(74.16,"It works that out from the pool's own numbers.\\NNo outside price feed. Nobody to bribe."),
(81.70,"If they fell short, their bond pays you the difference."),
(85.60,"That same hour. You don't have to do anything."),
(89.92,"But what if they keep losing?"),
(92.06,"Then the bond runs out,"),
(95.24,"the code fires them, and your money goes back\\Nto safe, boring, full range."),
(101.92,"And they can't get paid for luck."),
(106.76,"Their 20% cut only counts on gains above doing nothing,"),
(112.08,"and above what their own range would have made\\Nif they'd just sat still."),
(120.42,"So a big lucky bet earns them nothing extra."),
(125.04,"Therefore, curators become a market."),
(128.32,"Anyone can back a curator they believe in.\\NYou add to their bond,"),
(132.48,"you share their fees, and you take the first hit\\Nif they're wrong."),
(137.34,"This is live on Unichain Sepolia."),
(140.74,"Here's a vault."),
(143.86,"There's its bond, and the line it has to beat every hour."),
(149.92,"And here it is, settling every hour."),
(153.48,"Depositors pay a small premium into the bond,\\Nso backers earn a yield for taking the risk."),
(160.28,"And remember that manager I said you'd see get fired?"),
(164.30,"Here it is. A real transaction."),
(167.62,"They missed the line."),
(169.10,"Their bond paid out, and the vault\\Nput itself back at full range."),
(176.82,"No vote. No admin. Just the code."),
(180.68,"Now go back to those trial-passing managers\\Nwho left people behind more than half the time."),
(186.54,"With a Hurdle bond, that drops to about 4%."),
(193.16,"And that \"doing nothing\" line isn't an estimate."),
(199.60,"It matches an independent calculation to a thousandth\\Nof a basis point, across 166 real hourly settlements."),
(210.48,"One honest limit."),
(211.50,"Someone trading with themselves can drain a bond,\\Nbut only from a vault that's sitting idle."),
(218.44,"A curator who stays in range shuts that down.\\NIt's all written up in the repo."),
(223.90,"So here's the whole thing in one line."),
(227.76,"Your curator beats doing nothing,\\Nor pays you the difference."),
(232.34,"That's Hurdle. Thanks.")]
words=[w for s in json.load(open("vo/tx.json")) for w in s["w"]]
def ts(t): h=int(t//3600); m=int(t%3600//60); s=t%60; return f"{h}:{m:02d}:{s:05.2f}"
def srt(t): ms=int(round(t*1000)); return f"{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d},{ms%1000:03d}"
ev=[];sr=[]
for i,(a,txt) in enumerate(C):
    nxt=C[i+1][0] if i+1<len(C) else 236.0
    last=max([w[1] for w in words if a-0.05<=w[0]<nxt-0.05] or [a+1.5])
    b=min(max(last+0.5,a+1.4),nxt-0.05)
    ev.append(f"Dialogue: 0,{ts(a)},{ts(b)},Default,,0,0,0,,{txt}")
    sr.append(f"{i+1}\n{srt(a)} --> {srt(b)}\n{txt.replace(chr(92)+'N',chr(10))}\n")
hdr="""[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 2

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,DejaVu Sans,44,&H00FFFFFF,&H00FFFFFF,&H00000000,&H0A000000,1,0,0,0,100,100,0,0,4,16,0,2,80,80,50,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
open("vo/subs.ass","w").write(hdr+"\n".join(ev)+"\n")
open("../hurdle-demo-final.srt","w").write("\n".join(sr))
print(len(C),"cues")
