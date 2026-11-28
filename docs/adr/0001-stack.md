# ADR 0001 — Stack: Cloudflare + Effect v4 + Effect UI

Status: accepted (2026-11-28)

Decision (user): build a Hyperswitch-class payment orchestrator on the
Cloudflare stack, using Effect for the backend and Effect UI
(https://ui.effect.website/) for the frontend. "We should be more ambitious."

- Backend: `effect@4.x` (pinned, currently 4.1.7) + `@effect/platform-cloudflare`
  (same version). HttpApi for the API, Schema for every boundary.
- Runtime: Workers, Durable Objects (SQLite), D1, KV, Queues, Workflows, R2,
  Analytics Engine, Secrets.
- Frontend: `@effect/ui` + `@effect/ui-kit` (Elm-architecture, not React),
  installed from pkg.pr.new pinned to one SHA for all `@effect/ui*` packages.
- Package manager: pnpm workspaces. Lint: Oxlint + `@cloudflare/oxlint-config`.

Consequence: Effect UI is in public preview and not on npm; pin the SHA and
read `node_modules/@effect/ui/AGENTS.md` before writing UI code.
