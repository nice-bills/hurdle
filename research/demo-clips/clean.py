import subprocess, sys, os, json
name = sys.argv[1]; raw = f"raw/{name}.mkv"; fd = f"frames/{name}"; os.makedirs(fd, exist_ok=True)
info = json.loads(subprocess.check_output(["ffprobe","-v","error","-show_frames","-show_entries","frame=width,height,pts_time","-of","json",raw]))["frames"]
subprocess.check_call(["ffmpeg","-v","error","-y","-i",raw,"-c:v","copy","-f","image2",f"{fd}/%04d.jpg"])
dur = float(subprocess.check_output(["ffprobe","-v","error","-show_entries","format=duration","-of","csv=p=0",raw]))
keep = [(i+1, float(f["pts_time"])) for i, f in enumerate(info) if f["width"]==1920 and f["height"]==1080]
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
