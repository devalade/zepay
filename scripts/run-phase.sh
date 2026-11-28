#!/usr/bin/env bash
# Run one build phase with OpenCode v2 + DeepSeek v4.1 Flash (ADR 0004).
# usage: scripts/run-phase.sh <phase-number> [extra instructions...]
set -euo pipefail
export _ZO_DOCTOR=0
cd "$(dirname "$0")/.."
phase="$1"; shift || true
extra="${*:-}"
mkdir -p .runs
log=".runs/phase-${phase}-$(date +%Y%m%d-%H%M%S).log"
prompt="You are implementing Zepay. Read AGENTS.md, docs/SPEC.md, docs/PHASES.md and docs/adr/* first.
Implement Phase ${phase} of docs/PHASES.md completely, and nothing from later phases.
Work autonomously until 'pnpm check' is green. Commit atomically with git as you go (stay on main).
${extra}
Finish with: a list of what you built, any spec deviation with reason, and the last 30 lines of 'pnpm check' output."
opencode2 run -m opencode-go/deepseek-v4.1-flash --auto --title "zepay phase ${phase}" "$prompt" 2>&1 | tee "$log"
