# Zepay — agent guide

Read `CONTEXT.md` first. It defines the business language and rules. Use its
terms in code names, UI copy, and commit messages. `docs/adr/` holds the few
decisions that are hard to reverse, and `docs/SPEC.md` holds the product scope.

## Skills to load

Load the skill before the matching work. Skills live in `~/.agents/skills/<name>/SKILL.md`
unless a path is given.

| Work | Skill |
|---|---|
| Any TypeScript or Effect code | `coding-standards`, `code-like-alade` |
| Worker, bindings, queues, crons | `workers-best-practices`, `cloudflare` |
| Durable Objects (payment, vault, router stats) | `durable-objects` |
| Local Worker tooling, D1 commands | `wrangler` |
| Portal and checkout UI | `frontend-design`, `emil-design-eng`, `/Users/macuser/Works/skills/premium-ui/SKILL.md` |
| Domain terms, new business rules, ADRs | `grill-with-docs` (update `CONTEXT.md` inline; ADR only if hard to reverse, surprising, and a real trade-off) |
| Structure and refactors | `improve-codebase-architecture` |
| Lint setup or upgrades | `agentic-alade` (lint section) |
| Before commit | `deslop`, `no-comments` |
| Orchestrated multi-unit runs | `poteto-mode` |

Library docs ship in `node_modules`. Read them before using the library, and verify every import exists:
`effect/AGENTS.md`, `@effect/platform-cloudflare/AGENTS.md`, `@effect/ui/AGENTS.md`,
and `alchemy` / `@alchemy.run/cloudflare` (plus https://alchemy.run/llms.txt). Effect is v4.
v3 APIs and docs are wrong here.

## Hard rules

- Errors: only the tagged errors in `packages/domain/src/errors`. No `throw`, no `any`, no `as`, no `!`, no untyped catch-alls. Switches over unions are exhaustive.
- Money is a whole number of minor units. No floats.
- `packages/domain` and `packages/core` are pure. No Cloudflare imports, no `Date.now()`, no `Math.random()`. Use `Clock` and the injected random source.
- No secret key in browser code or build output. No real secrets in the repo.
- Lint is Oxlint with `@cloudflare/oxlint-config`. Never disable or weaken a rule to pass.
- Tests make no network calls. Assert behavior, not internals.

## How work gets done

- Code is written by OpenCode (`opencode2 run -m opencode-go/deepseek-v4.1-flash`), one brief per unit.
  The supervising Claude Code session writes briefs and docs, reviews every diff, and deploys.
- Done means `pnpm check` is green (lint, typecheck, tests) and the work is in atomic commits on `main`.
  Paste the tail of `pnpm check` in your report.
- UI work also needs screenshots at 390 and 1440 wide, reviewed before you call it done.
- Deploy: `pnpm deploy:dev` / `pnpm deploy` (Alchemy). See `docs/DEPLOY.md`.

## UI copy

Write for the merchant or the shopper, never about the implementation. No subtitles that explain URLs, paging, schemas, the API/SDK, sessions or storage. Most section headers need no subtitle. Errors say what happened and what to do next, plus a trace ID for support. Empty states are one line and one action.

## One place per thing

Every action and every fact appears in exactly one place in the UI. Before adding a button, link, card or stat, check that it doesn't already exist elsewhere. If it does, link to that place or leave it out. Don't add extra features or helper surfaces beyond the request.
