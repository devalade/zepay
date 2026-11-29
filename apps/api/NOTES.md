# U08 status, API worker spine

`pnpm check` is green on `unit/U08` at the commit that adds this file. Every
slice below is done unless it says otherwise.

## Slice status

1. Env and D1 schema, **done**. `src/env.ts` validates every binding with a
   `Schema.declare` predicate at the edge, `migrations/0001_init.sql` creates all
   nine tables the brief lists plus `payment_events` (the `GET /v1/events` read
   model) and `idempotency_keys` (create's replay record, see deviations).
2. Repos, **done**, as modules of functions over `D1Database` (`src/db/*.ts`).
3. Auth, **done**. Bearer `sk_`/`pk_` keys, SHA-256 hash lookup, no plaintext in
   D1.
4. Idempotency, **done**. In `PaymentDO` for every command whose target payment
   exists; in D1 (`idempotency_keys`) for `create`, whose target does not exist
   before the key is minted.
5. `PaymentDO`, **done**. Event log and idempotency table in `ctx.storage.sql`,
   PSP references in `attempt_references`, projections into D1.
6. `RouterStatsDO`, **done**. Beta counters per routing key, breaker state per
   account, one RPC snapshot and one commit per flow.
7. Handlers, **done** for payments, refunds, connector accounts, routing
   (get/put/simulate), webhooks (endpoints, events, replay), errors taxonomy,
   analytics (empty but typed), health, `/openapi.json`. `tokens` answers
   `Unauthorized` until U09. `pspWebhooks.receive` answers 500 until U10 so a
   provider retries instead of trusting a false ack.
8. Edge error handler, **done**. `src/http/trace.ts` stamps `x-request-id`,
   provides it to handlers, turns a defect into the fixed `internal_error` body
   with that id, logs the cause, and maps a request-decode failure to the 422
   validation body instead of a 500.
9. Pool-workers tests, **done**: 11 e2e tests plus the existing health test.
10. Wiring, **done**: `package.json` deps, `tsconfig` references, `vitest.config.ts`
    setup file, entry module.

## What is green end to end

`POST /v1/payments` (automatic and manual capture), `GET /v1/payments`,
`GET /v1/payments/:id`, `POST /v1/payments/:id/capture`,
`POST /v1/payments/:id/confirm`, `POST /v1/payments/:id/cancel`,
`POST /v1/refunds`, `GET /v1/refunds/:id`, `GET|POST|PATCH /v1/connector_accounts`,
`POST /v1/connector_accounts/:id/test`, `GET|PUT /v1/routing`,
`POST /v1/routing/simulate`, `GET|POST /v1/webhook_endpoints`,
`GET /v1/events`, `POST /v1/webhook_deliveries/:id/replay`, `GET /v1/errors`,
`GET /v1/analytics/overview`, `GET /health`, `GET /openapi.json`.

## Next command

```
cd /Users/macuser/Works/personal/zepay-wt/U08 && pnpm install && pnpm check
```

## Deviations, with the reason

- **Repos are function modules, not `Context.Service` layers.** One
  implementation, no test seam: tests run the real D1. A layer per table would
  add seven wrappers and no behaviour.
- **`create` idempotency lives in D1.** `PaymentDO` is keyed by payment id, and a
  replay of `create` arrives before any id exists, so a DO table cannot serve it.
- **`payment_events` and `idempotency_keys` were added to the schema.** The brief
  lists nine tables; `GET /v1/events` needs an event read model, and create needs
  a replay record outside the DO.
- **Routing country comes from the merchant row** (`merchants.country`, default
  `NG`) because `PaymentCreateRequest` carries no country. New gate for the
  parent: add a country field or a per-payment country.
- **The simulator does not set `captured` on an automatic authorize.** The
  engine therefore calls `adapter.capture` itself when `captureMode` is
  `automatic` and the provider neither captured nor reported `pending`. Report to
  the connectors package: the simulator should answer `captured: true` when the
  request asks for automatic capture, like the five adapters do after U06f.
- **`x-request-id` and `Idempotency-Key` are canonicalized at the edge.** The
  shared `IdempotentHeaders` schema spells the header in canonical case while
  Workers lowercases incoming names; the edge restores the spelled form.
- **`PUT /v1/routing` returns the stored engine document**, not the request body,
  so a merchant sees defaults the engine applied.
- **`connector_accounts/:id/test` decodes credentials and builds the client
  without a network probe.** There is no "verify credentials" call on any of the
  five adapters; probing would mean inventing one.
- **`worker-configuration.d.ts` is hand-edited** to declare `TEST_MIGRATIONS`,
  `VAULT_KEY` and structural `PAYMENT`/`ROUTER_STATS` namespace types, because
  the generated RPC mapped types resolve to `error` under the type-aware lint.
  Rerunning `wrangler types` will drop these lines.
- **Ledger and payments projections are best effort.** The DO's own storage is
  the record of record; a projection failure is logged and repaired by the next
  write instead of failing a committed payment.
- **`Projection` totals use SQLite INTEGER sums.** Fine for minor units in
  practice; a merchant trading beyond 2^63 minor units in one account would
  overflow.

## Follow-ups for U09 to U13

- **U09 vault**: own `sealCredentials`/`openCredentials` (`src/sealing.ts`) with
  `VaultDO`; the key currently comes from the `VAULT_KEY` secret and a run
  without it refuses to store credentials. Implement `POST /v1/tokens` and point
  `provider`/`bankCode` fields at it.
- **U10 webhooks**: replace `PspWebhooksLive` (500) with the real inbound route;
  it must verify with the account's connector, then advance `requires_action` /
  `pending` payments through the engine. `attempt_references` already holds the
  PSP reference per attempt.
- **U11 workflows**: refund reconciliation through `syncRefund`; the refund row
  starts `pending` and is settled by the engine today.
- **U12 analytics**: replace the empty `AnalyticsGroup` payload with a query over
  `ledger_entries` and `payment_events`.
- **U13 dashboard**: `GET /v1/payments` cursor is the last id (ULIDs sort by
  creation), `GET /v1/events` cursor is the last event id.
- **Concurrency**: `RouterStatsDO` snapshot and commit are two RPCs, so two
  concurrent payments can lose one stat update. Move the read-modify-write into
  the stats DO if the bandit ever matters for money.
- Export `toValidationFailed` from `@zepay/core` instead of the copies in
  `src/validation.ts` and the connectors registry.
