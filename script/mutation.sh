#!/usr/bin/env bash
# One-command mutation run. Needs foundry and python3 (stdlib only).  See script/mutation.py.
#   script/mutation.sh run --suite after    # all mutants vs the whole suite, results in research/mutation-results-after.tsv
#   script/mutation.sh run --suite before   # vs the suite without script/mutation-new-tests.txt
#   script/mutation.sh report               # table into research/mutation.md
set -euo pipefail
cd "$(dirname "$0")/.."
exec python3 -I script/mutation.py "${@:-run}"
