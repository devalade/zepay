# ADR 0004 — Implementation is executed by OpenCode v2 + DeepSeek v4.1 Flash

Status: accepted (2026-11-28)

Decision (user): "execution should be done by opencode2 with the model
deepseek v4.1 flash".

- Code is written by `opencode2 run -m opencode-go/deepseek-v4.1-flash --auto`,
  one phase of `docs/PHASES.md` per run.
- The `opencode/` provider route has no credits; use `opencode-go/`.
- Claude Code writes specs/ADRs, reviews each phase (lint, typecheck, tests,
  reading the diff) and sends fixes back to OpenCode rather than coding itself.
