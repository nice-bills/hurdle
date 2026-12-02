#!/bin/bash
# Replays every real week through test/$V/WinningCurator*.t.sol (V=v10 by default; V=v9 for the earlier numbers) and prints one ROW line per curator and week.
# Render the table: script/winning-curator.sh > /tmp/rows.txt; python3 -I research/winning-curator/table.py /tmp/rows.txt
# About 30 s per week. Never run in the default `forge test`: the test skips unless REPLAY_CSV is set.
set -euo pipefail
cd "$(dirname "$0")/.."
V="${V:-v10}"
UP="V${V#v}"
export PATH="$HOME/.foundry/bin:$PATH"
for csv in data/weeks/2026-10-10.csv data/weeks/2026-10-17.csv data/weeks/2026-10-24.csv data/weeks/2026-10-31.csv data/weeks/2026-11-07.csv; do
  REPLAY_CSV="$csv" forge test --match-path "test/$V/WinningCurator$UP.t.sol" -vv | grep -E '^\s+ROW\||FAIL' | sed 's/^ *//' || true
done
