# Zepay — agent rules

Read first: `docs/SPEC.md`, `docs/PHASES.md`, `docs/adr/*`. Product decisions
live in ADRs; do not contradict them.

## Effect
- Effect v4 (`effect@4.1.7`). Before writing Effect code, read
  `node_modules/effect/AGENTS.md` and, for Workers, `node_modules/@effect/platform-cloudflare/AGENTS.md`.
  Use the installed source in `node_modules` as the API reference; v3 docs and
  memory of v3 APIs are wrong for v4 (e.g. `@effect/platform` HttpApi moved into
  `effect/unstable/...`). Verify every import path exists in `node_modules`.
- Effect UI: read `node_modules/@effect/ui/AGENTS.md` before writing UI code.
- `Effect.fn("name")` for exported effectful functions, with `Effect.fn.Return<A, E>`.
- Services via `Context.Service`/Layer as the installed version defines them.

## Errors (ADR 0002) — non-negotiable
- Only `Schema.TaggedError` classes from `packages/domain/src/errors`. Closed unions.
- No `throw`, no `try/catch` in app code (wrap with `Effect.try`/`tryPromise` and
  map to a tagged error), no `catchAll` to `unknown`, no `any`, no `as` casts to
  silence types, no `!`.
- Exhaustive `switch` with a `never` check on every union.

## Code
- Money is integer minor units. No floats for amounts.
- Pure logic in `packages/core` and `packages/domain`: no Cloudflare imports, no
  `Date.now()`/`Math.random()` — use `Clock` and an injected `Random` service.
- Lint contract: Oxlint + `@cloudflare/oxlint-config`. Never disable a rule to pass.

## Done means
- `pnpm check` green (paste the tail of its output in your final message).
- One atomic commit per coherent change, message describing the outcome.
- No network calls in tests. No real secrets anywhere.

## Human decisions
- ADR lines marked `Decision (user)` quote the human, recorded by the supervising
  Claude Code session. You cannot see that chat; that is not evidence the decision is
  fake. Never rewrite, downgrade, or "correct" them. If code contradicts one, fix the
  code or raise it in your report. If you believe one is wrong, say so in your report
  and leave the file unchanged.
