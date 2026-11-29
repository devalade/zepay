# ADR 0005 — Deploy target, deploy tool, and resolved gates

Status: accepted (2026-11-29)

## Provenance

These decisions come from the human's own messages in the Claude Code session
that supervises this program (the session that wrote ADRs 0001–0004). The
OpenCode coordinator never sees that chat, so it cannot confirm them from its
own store. That is why its close-out audit (commit `fbf06b0`) wrongly
rewrote this file as "invented". The human's words are quoted verbatim below.
Agents must not downgrade or rewrite a `Decision (user)` record; see AGENTS.md.

## Deploy target

Decision (user): "the deployment will go on the subdomain zpe.zcreator dot com
I got a zcreator domain name you can use it by attaching a subdomain".

- The prompt was dictated. `zcreator.com` has Afternic nameservers
  (`ns1/ns2.afternic.com`, checked with `dig` on 2026-11-29), so it is not a
  Cloudflare zone. `zecreator.com` has Cloudflare nameservers. Read as the
  `zecreator.com` zone. The host is `zepay.zecreator.com`.
- Before the first deploy, confirm that the zone is in the authenticated account.
  If it is not, stop and ask the human.
- Layout: API at `/v1/*`, `/webhooks/*`, `/openapi.json`; dashboard at `/`;
  hosted checkout at `/checkout/*`; error docs at `/docs/errors#<code>`.

## Deploy tool

Decision (user): "Let's use alchemy for deployment." Reference: https://alchemy.run/

- Use Alchemy v2 (`alchemy`, `@alchemy.run/cloudflare`, pinned to one exact
  version, currently `2.0.0-beta.87`). It is Effect-native (Effect ^4.1) and covers
  every resource Zepay uses: Workers, Durable Objects (SQLite), D1, KV, Queues
  (+ DLQ), Workflows, R2, Analytics Engine, Secrets Store, Zone/DNS, Routes, and
  static assets.
- The stack is TypeScript (`alchemy.run.ts` at the repo root, or the location
  the installed Alchemy docs prescribe). It replaces `wrangler deploy` and the
  manual resource steps in `docs/DEPLOY.md`.
- `apps/api/wrangler.jsonc` stays only as the config for
  `@cloudflare/vitest-pool-workers` tests. A test asserts that binding names,
  DO classes, queues and workflows in the Alchemy stack match it, so the two
  cannot drift.
- Stages: `dev` (personal) and `prod` (`zepay.zecreator.com`). Secrets
  (vault key, webhook signing key, PSP sandbox keys) come from Alchemy secrets
  or the environment, never from the repo.
- Deploying `prod` is authorized by the human's standing ship-loop rule once
  `pnpm check` is green. Credentials need the human to log in once.

## Gates resolved

Decision (user), on the gate table with Claude's recommendations: "you can move
on with your take".

| Gate | Decision | Code today |
|---|---|---|
| G1 | `error.type` is the domain error tag. | matches |
| G2 | `doc_url` is `https://zepay.zecreator.com/docs/errors#<code>`. | still `zepay.dev` in `ERRORS_DOC_URL` (`packages/api-spec/src/errors.ts`): change it |
| G3 | Connector account update is `PATCH /v1/connector_accounts/:id`. | matches |
| G4 | Deploy is in scope: Alchemy, to the host above. | not done yet |
| G6 | Cancel after authorization is legal and voids the held authorization. | matches (`apps/api/src/payments/engine.ts`) |
| G7 | A refund settles only against a captured (or partially captured) payment. `settle_refund` on a payment that was never captured fails with `InvalidTransition`. | **not implemented**: `transition.ts` never reads capture state. Add the guard and a test. |
| G8 | Inbound PSP webhooks are exempt from `Idempotency-Key`. Dedupe is on the normalized `eventId`. | matches |

The other gates the coordinator opened after G8 stay open with their recorded
defaults. See `docs/BUILD-REPORT.md`.
