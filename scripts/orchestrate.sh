#!/usr/bin/env bash
# Start (or continue) the pstack Orchestrate coordinator in OpenCode v2 (ADR 0004).
# usage: scripts/orchestrate.sh            # new coordinator session
#        scripts/orchestrate.sh --continue # resume after a restart
set -euo pipefail
export _ZO_DOCTOR=0
cd "$(dirname "$0")/.."
mkdir -p .runs
log=".runs/orchestrate-$(date +%Y%m%d-%H%M%S).log"
read -r -d '' prompt <<'P' || true
/poteto-mode Orchestrate this whole project with pstack: build Zepay to completion.

Program: the Unit DAG at the end of docs/PHASES.md (U00..U15). Content of each unit is the matching
phase in docs/PHASES.md plus docs/SPEC.md. Read AGENTS.md, docs/SPEC.md, docs/PHASES.md, docs/adr/* first.
U00 (scaffold) was interrupted mid-run: its partial, unverified work is on branch unit/U00 (commit 8b4ba2b). Make U00 the pilot:
a worker finishes it from that branch in its own worktree until `pnpm check` is green, then you land it.

Done predicate: every unit U00..U15 landed on main, each ledger-verified unit-test-verified or better
(U13/U14 need live-ui-verified via control-ui at 390px and 1440px), and `pnpm check` green on main.

Standing orders (write these verbatim into preferences.md before any spawn):
1. Code is written only by poteto-agent subagents (model opencode-go/deepseek-v4.1-flash). The coordinator never edits code.
2. Verifiers run read-only on poteto-judge (different model family). Verifiers never write code.
3. No git remote, no PRs. Each unit works on branch unit/<id> in its own git worktree under ../zepay-wt/<id>. The coordinator lands verified units on main by fast-forward or clean cherry-pick, then runs `pnpm install && pnpm check` on main. Skip `orch frontier set` (no forge); track landed SHAs in units.tsv.
4. Errors follow ADR 0002 exactly: closed Schema.TaggedError unions, no throw, no any, no casts, exhaustive switches.
5. Effect v4.1.7 only. Workers read node_modules/effect/AGENTS.md (and @effect/platform-cloudflare, @effect/ui AGENTS.md when relevant) before coding and verify every import exists in node_modules.
6. Lint contract: Oxlint + @cloudflare/oxlint-config. Never disable or weaken a rule to pass.
7. No network calls in tests, no real secrets, no deploys, no wrangler login. Deploy is a human gate.
8. A worker writes only its unit's paths from the DAG table. Shared wiring (apps/api main/wrangler/package.json) in one small final commit.
9. Every worker report ends with the tail of `pnpm check` from its worktree and its head SHA.
10. In-flight cap: 6 workers. Parallelize every unit whose needs have landed.
11. Product decisions stay as written in docs/adr. A needed product call goes to gates.md with a default, and work continues around it.
12. Commit atomically with outcome-describing messages.

Do not stop to ask me anything; park human gates in gates.md and keep going until the predicate holds.
At close, write a final report to docs/BUILD-REPORT.md and commit it.
P
opencode2 run -m opencode-go/deepseek-v4.1-flash --auto --title "zepay orchestrate" "$@" "$prompt" 2>&1 | tee "$log"
