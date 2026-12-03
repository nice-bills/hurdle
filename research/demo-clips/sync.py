# Cut the screen clips to the voiceover (vo/voice.m4a). Times are voice seconds.
import subprocess, os
X=0.4  # crossfade
# (clip, src_start, out_start, out_end, pad_start)   out_end of last = video end
segs=[
 ("c01-problem",0,    0.0,  18.4,0),   # 66% line
 ("c02-chart",  0,   18.4,  40.6,0),   # trial chart, 54%
 ("c06-home",   0,   40.6,  54.2,0),   # "I'm Williams, this is Hurdle"
 ("c03-vault",  0,   54.2, 101.6,0),   # picture it ... full range
 ("c04-terms",  3.0,101.6, 124.7,0),   # can't get paid for luck (Terms click on "luck")
 ("c05-back",   0.9,124.7, 137.0,0),   # curators become a market (Back click on "back a curator")
 ("c06-home",   4.0,137.0, 140.4,0),   # live on Unichain Sepolia
 ("c07-activity",0, 140.4, 149.6,4.0,3.6), # here's a vault, its bond, the line (hover on "line")
 ("c07-activity",3.6,149.6,160.0,0),   # settling every hour (Activity click on "settling")
 ("c08-fired",  0,  160.0, 164.0,0),   # remember that manager...
 ("c09-firetx", 0,  164.0, 174.0,0),   # a real transaction
 ("c08-fired",  4.0,174.0, 180.4,0),   # no vote, no admin, just the code
 ("c02-chart",  8,  180.4, 193.0,0),   # 54% -> 4%
 ("c10-par",    0,  193.0, 210.2,0),   # 0.001 bp
 ("c11-wash",   0,  210.2, 223.6,0),   # honest limit
 ("c12-close",  0,  223.6, 236.0,0),   # one line, thanks
]
def dur(f): return float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",f]))
os.makedirs("seg",exist_ok=True)
files=[]
for i,(c,s,a,b,ps,*se) in enumerate(segs):
    need=b-a+(X if i<len(segs)-1 else 0)
    src=f"mp4/{c}.mp4"; avail=(se[0]-s) if se else dur(src)-s-0.05
    body=need-ps
    if avail>=body: vf=f"trim=start={s}:duration={body:.3f},setpts=PTS-STARTPTS"; how="trim"
    elif body/avail<=1.25: vf=f"trim=start={s}:duration={avail:.3f},setpts=(PTS-STARTPTS)*{body/avail:.4f}"; how=f"stretch x{body/avail:.2f}"
    else: vf=f"trim=start={s}:duration={avail:.3f},setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration={body-avail+0.1:.3f}"; how=f"hold +{body-avail:.1f}s"
    if ps: vf+=f",tpad=start_mode=clone:start_duration={ps}"
    vf+=f",fps=30,trim=duration={need:.3f},setpts=PTS-STARTPTS"
    out=f"seg/{i:02d}.mp4"; files.append((out,need))
    subprocess.check_call(["ffmpeg","-v","error","-y","-i",src,"-vf",vf,"-an","-c:v","libx264","-crf","14","-preset","fast","-pix_fmt","yuv420p",out])
    print(f"{int(a//60)}:{a%60:04.1f} {c:13s} {how}")
args=["ffmpeg","-v","error","-y"]
for f,_ in files: args+=["-i",f]
args+=["-i","vo/voice.m4a"]
fl=[];cur="[0:v]";off=0
for i in range(1,len(files)):
    off+=files[i-1][1]-X; o=f"[v{i}]"
    fl.append(f"{cur}[{i}:v]xfade=transition=fade:duration={X}:offset={off:.3f}{o}"); cur=o
end=off+files[-1][1]
fl.append(f"{cur}fade=t=out:st={end-1.0:.3f}:d=1.0,format=yuv420p[v]")
fl.append(f"[{len(files)}:a]highpass=f=70,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=48000,apad,atrim=0:{end:.3f}[a]")
args+=["-filter_complex",";".join(fl),"-map","[v]","-map","[a]","-c:v","libx264","-crf","18","-preset","medium","-c:a","aac","-b:a","192k","-movflags","+faststart","../hurdle-demo-final.mp4"]
subprocess.check_call(args); print("end",round(end,2))
