# prints "file yavg_bottom yavg_right" for each jpg given
for f in "$@"; do
 b=$(ffmpeg -v error -i $f -vf "crop=1920:24:0:1052,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-" -f null - 2>/dev/null | grep -o 'YAVG=[0-9.]*' | cut -d= -f2)
 r=$(ffmpeg -v error -i $f -vf "crop=24:1080:1892:0,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-" -f null - 2>/dev/null | grep -o 'YAVG=[0-9.]*' | cut -d= -f2)
 echo "$f $b $r"; done
