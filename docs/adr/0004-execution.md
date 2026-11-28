# ADR 0004 — Implementation is executed by OpenCode v2 + DeepSeek v4.1 Flash

Status: accepted (2026-11-28)

Decision (user): "execution should be done by opencode2 with the model
deepseek v4.1 flash".

- Code is written by `opencode2 run -m opencode-go/deepseek-v4.1-flash --auto`,
  one phase of `docs/PHASES.md` per run.
- The `opencode/` provider route has no credits; use `opencode-go/`.
- Claude Code writes specs/ADRs, reviews each phase (lint, typecheck, tests,
  reading the diff) and sends fixes back to OpenCode rather than coding itself.

## Update 2026-11-28 — orchestrated with pstack

Decision (user): "orchestrate pstack to build this."

- An OpenCode v2 coordinator session runs pstack's `/poteto-mode` **Orchestrate**
  playbook over the Unit DAG in `docs/PHASES.md`.
- Coordinator and all code-writing workers (`poteto-agent`) run on
  `opencode-go/deepseek-v4.1-flash`. Read-only verifiers may use `poteto-judge`
  (a different model family, per the playbook's verifier rule); they never write code.
- No GitHub remote: units are branches in their own git worktrees; the
  coordinator lands verified units on `main` by fast-forward or clean cherry-pick.
