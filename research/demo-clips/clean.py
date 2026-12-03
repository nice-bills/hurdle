import subprocess, sys, os, json
name = sys.argv[1]; raw = f"raw/{name}.mkv"; fd = f"frames/{name}"; os.makedirs(fd, exist_ok=True)
info = json.loads(subprocess.check_output(["ffprobe","-v","error","-show_frames","-show_entries","frame=width,height,pts_time","-of","json",raw]))["frames"]
subprocess.check_call(["ffmpeg","-v","error","-y","-i",raw,"-c:v","copy","-f","image2",f"{fd}/%04d.jpg"])
dur = float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",raw]))
def yavg(path, crop):
    o = subprocess.run(["ffmpeg","-v","error","-i",path,"-vf",f"crop={crop},signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-","-f","null","-"],capture_output=True,text=True).stdout
    return float(o.split("YAVG=")[1].split()[0])
keep = []
bad = 0
for i, f in enumerate(info):
    if f["width"]!=1920 or f["height"]!=1080: continue
    p = f"{fd}/{i+1:04d}.jpg"
    if yavg(p,"1920:24:0:1052") < 3 and yavg(p,"24:1080:1892:0") < 3: bad += 1; continue
    keep.append((i+1, float(f["pts_time"])))
lines = []
for k,(idx,t) in enumerate(keep):
    start = 0.0 if k==0 else t
    end = keep[k+1][1] if k+1 < len(keep) else dur
    lines.append(f"file '{os.path.abspath(fd)}/{idx:04d}.jpg'\nduration {max(end-start,0.034):.3f}")
lines.append(f"file '{os.path.abspath(fd)}/{keep[-1][0]:04d}.jpg'")
open(f"{fd}.txt","w").write("\n".join(lines)+"\n")
subprocess.check_call(["ffmpeg","-v","error","-y","-f","concat","-safe","0","-i",f"{fd}.txt","-vf","scale=1920:1080,fps=30,format=yuv420p","-c:v","libx264","-crf","16","-preset","medium",f"mp4/{name}.mp4"])
gaps = max((keep[i+1][1]-keep[i][1]) for i in range(len(keep)-1)) if len(keep)>1 else 0
print(name, len(keep), "frames kept, max gap", round(gaps,2), "s, dur", round(dur,1))
