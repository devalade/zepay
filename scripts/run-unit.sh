#!/usr/bin/env bash
# Run one OpenCode unit from .runs/<id>-brief.md after an optional predecessor.
# usage: scripts/run-unit.sh <id> "<title>" [wait-for-id|pid:<pid>]
set -uo pipefail
export _ZO_DOCTOR=0
cd "$(dirname "$0")/.."
id="$1"; title="$2"; after="${3:-}"
case "$after" in
  "") ;;
  pid:*) p="${after#pid:}"; while kill -0 "$p" 2>/dev/null; do sleep 20; done ;;
  *) until [ -f ".runs/$after.done" ]; do sleep 20; done ;;
esac
opencode2 run -m opencode-go/deepseek-v4.1-flash --auto --title "zepay $id $title" \
  "$(cat ".runs/$id-brief.md") (Work on main in $(pwd). Commit atomically.)" > ".runs/$id.log" 2>&1
code=$?
echo "$code" > ".runs/$id.done"
echo "$id finished with exit $code"
