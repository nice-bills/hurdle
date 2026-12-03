#!/usr/bin/env bash
# shot-readme.sh name needle offset seconds
T=hurdle-recording; NAME=$1; NEEDLE=$2; OFF=$3; SECS=$4; D=/home/bills/code/hurdle/research/demo-clips
browse navigate --json '{"tab":"hurdle-recording","url":"https://github.com/nice-bills/hurdle/blob/master/README.md","waitUntil":"settle","timeout":45000}' >/dev/null; sleep 5
browse eval --json "$(python3 -c 'import json;print(json.dumps({"tab":"hurdle-recording","expression":open("'$D'/readme.js").read()}))')" >/dev/null
browse eval --json '{"tab":"hurdle-recording","expression":"window.scrollTo(0,0); true"}' >/dev/null
browse hover --json '{"tab":"hurdle-recording","x":1275,"y":715}' >/dev/null 2>&1; sleep 1
browse recording --json "{\"tab\":\"$T\",\"action\":\"start\",\"path\":\"$NAME.mkv\",\"frameRate\":30,\"quality\":92,\"maxDurationMs\":120000}" >/dev/null
sleep 2
browse eval --json "$(python3 -c 'import json,sys;print(json.dumps({"tab":"hurdle-recording","expression":open("'$D'/focus.js").read(),"arg":[sys.argv[1],int(sys.argv[2])]}))' "$NEEDLE" "$OFF")" 
sleep $((SECS-4))
stop=$(browse recording --json "{\"tab\":\"$T\",\"action\":\"stop\"}")
p=$(echo "$stop" | python3 -c 'import json,sys;print(json.load(sys.stdin)["path"])'); cp "$p" $D/raw/$NAME.mkv
echo "$NAME $(echo "$stop" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["durationMs"],d["frameCount"])')"
