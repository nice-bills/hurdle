T=hurdle-rec; D=/home/bills/code/hurdle/research/demo-clips
go(){ browse navigate --json "{\"tab\":\"$T\",\"url\":\"$1\",\"waitUntil\":\"settle\",\"timeout\":45000}" >/dev/null; sleep ${2:-6}; }
js(){ browse eval --json "$(python3 -c 'import json,sys;print(json.dumps({"tab":sys.argv[1],"expression":sys.argv[2]}))' $T "$1")"; }
jsarg(){ browse eval --json "$(python3 -c 'import json,sys;print(json.dumps({"tab":sys.argv[1],"expression":open(sys.argv[2]).read(),"arg":json.loads(sys.argv[3])}))' $T "$1" "$2")"; }
tab(){ r=$(browse snapshot --tab $T | grep -m1 "tab \"$1\"" | grep -o 'ref=e[0-9]*' | cut -d= -f2); browse click $r --tab $T >/dev/null; }
park(){ browse hover --json "{\"tab\":\"$T\",\"x\":1275,\"y\":715}" >/dev/null 2>&1; }
rstart(){ browse recording --json "{\"tab\":\"$T\",\"action\":\"start\",\"path\":\"$1.mkv\",\"frameRate\":30,\"quality\":92,\"maxDurationMs\":120000}" >/dev/null; RNAME=$1; }
rstop(){ s=$(browse recording --json "{\"tab\":\"$T\",\"action\":\"stop\"}"); p=$(echo "$s"|python3 -c 'import json,sys;print(json.load(sys.stdin)["path"])'); cp "$p" $D/raw/$RNAME.mkv; echo "$RNAME $(echo "$s"|python3 -c 'import json,sys;d=json.load(sys.stdin);print(round(d["durationMs"]/1000,1),"s",d["frameCount"],"frames")')"; }
readme(){ go "https://github.com/nice-bills/hurdle/blob/master/README.md" 5; js "$(cat $D/readme.js)" >/dev/null; js "window.scrollTo(0,0); true" >/dev/null; }
