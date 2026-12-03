import subprocess
# (clip, start, length) in voiceover order
seq=[("c01-problem",0,14),("c02-chart",0,22),("c03-vault",0,40),("c04-terms",0,26),("c05-back",0,20),
     ("c06-home",0,11.5),("c07-activity",0,19),("c08-fired",0,17),("c09-firetx",0,9.5),("c02-chart",8,10),
     ("c10-par",0,12),("c11-wash",0,12.5),("c12-close",0,11.5)]
X=0.4
args=["ffmpeg","-v","error","-y"]
for c,s,l in seq: args+=["-ss",str(s),"-t",str(l),"-i",f"mp4/{c}.mp4"]
f=[];cur="[0:v]";off=0
for i in range(1,len(seq)):
    off+=seq[i-1][2]-X
    out=f"[v{i}]"; f.append(f"{cur}[{i}:v]xfade=transition=fade:duration={X}:offset={off:.2f}{out}"); cur=out
f.append(f"{cur}fade=t=out:st={off+seq[-1][2]-0.8:.2f}:d=0.8,format=yuv420p[out]")
args+=["-filter_complex",";".join(f),"-map","[out]","-c:v","libx264","-crf","18","-preset","medium","-movflags","+faststart","../demo-screen-v2.mp4"]
subprocess.check_call(args)
t=0
for c,s,l in seq: print(f"{int(t//60)}:{t%60:04.1f}  {c}"); t+=l-X
