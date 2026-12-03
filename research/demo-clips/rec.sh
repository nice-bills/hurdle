#!/usr/bin/env bash
# usage: rec.sh <name> <url> <seconds> [js-before] [click-label-before] [click-label-during]
set -u
T=hurdle-recording; NAME=$1; URL=$2; SECS=$3; JS=${4:-}; PRE=${5:-}; DURING=${6:-}
OUT=/home/bills/code/hurdle/research/demo-clips/raw
ref(){ browse snapshot --tab $T | grep -m1 "$1" | grep -o 'ref=e[0-9]*' | cut -d= -f2; }
browse navigate --json "{\"tab\":\"$T\",\"url\":\"$URL\",\"waitUntil\":\"settle\",\"timeout\":45000}" >/dev/null
sleep 6
[ -n "$JS" ] && browse eval --tab $T --json "{\"tab\":\"$T\",\"expression\":$(python3 -c 'import json,sys;print(json.dumps(sys.argv[1]))' "$JS")}" >/dev/null && sleep 2
for l in $PRE; do browse click $(ref "tab \"$l\"") --tab $T >/dev/null; sleep 2; done
# park the mouse off content
browse hover --json "{\"tab\":\"$T\",\"x\":1270,\"y\":710}" >/dev/null 2>&1
res=$(browse recording --json "{\"tab\":\"$T\",\"action\":\"start\",\"path\":\"$NAME.mkv\",\"frameRate\":30,\"quality\":92,\"maxDurationMs\":120000}")
if [ -n "$DURING" ]; then sleep 2; browse click $(ref "tab \"$DURING\"") --tab $T >/dev/null; sleep $((SECS-2)); else sleep $SECS; fi
stop=$(browse recording --json "{\"tab\":\"$T\",\"action\":\"stop\"}")
p=$(echo "$stop" | python3 -c 'import json,sys;print(json.load(sys.stdin)["path"])')
cp "$p" "$OUT/$NAME.mkv"; echo "$NAME $(echo "$stop" | python3 -c 'import json,sys;d=json.load(sys.stdin);print(d["durationMs"],d["width"],d["height"],d["frameCount"])')"
