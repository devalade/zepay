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
4. Idempotency, **done and exact under concurrency**. In `PaymentDO` for every
   command whose target payment exists, serialized by `blockConcurrencyWhile`; in
   D1 (`idempotency_keys`) for `create`, whose target does not exist before the
   key is minted, written as a reservation before any side effect. See "How
   idempotency is exact".
5. `PaymentDO`, **done**. Event log and idempotency table in `ctx.storage.sql`,
   PSP references in `attempt_references`, projections into D1.
6. `RouterStatsDO`, **done**. Beta counters per routing key, breaker state per
   account, one RPC snapshot and one commit per flow.
7. Handlers, **done** for payments, refunds, connector accounts, routing
   (get/put/simulate), webhooks (endpoints, events, replay), errors taxonomy,
   analytics (empty but typed), health, `/openapi.json`. `tokens` answers
   `Unauthorized` until U09 lands, which it now has (see the U09 section).
   `pspWebhooks.receive` answers 500 until U10 so a
   provider retries instead of trusting a false ack.
8. Edge error handler, **done**. `src/http/trace.ts` stamps `x-request-id`,
   provides it to handlers, turns a defect into the fixed `internal_error` body
   with that id, logs the cause, and maps a request-decode failure to the 422
   validation body instead of a 500.
9. Pool-workers tests, **done**: 55 tests across 8 files, including the
   concurrency suite and a pinned body for every reachable error code.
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

## How idempotency is exact

Two mechanisms, one per side of the payment's life. Both were measured against
the harness before and after, because the promise is "exact, not best effort".

**`create` claims its key in D1 first.** The target payment does not exist when
the request arrives, so there is no DO to address. `reserveIdempotency` inserts
the row with the freshly minted `payment_id` and `status_code = 0` (an HTTP
status is never 0, so the column doubles as the reservation marker) before any
connector runs. A loser of that insert reads the row and sends its command to
the *same* payment id, so the DO answers it from its own idempotency table
instead of minting a second payment. The winner finishes with
`completeIdempotency`, and a reservation left behind by a request that died is
finished by the next retry against the payment it names, so a crash between the
reservation and the response converges on one payment instead of two.

**A payment's DO runs one command at a time.** `PaymentDO.execute` wraps the
command in `ctx.blockConcurrencyWhile`. Without it, the idempotency read and the
write that follows a connector call straddle the await: a duplicate could take a
second hold or a second refund while the first was at the PSP, and two
concurrent refunds on one key recorded two refunds. With the gate, the second
command finds the stored response and replays it. The state machine is
untouched: a command that is illegal on its own still fails `InvalidTransition`.

Hash descriptors name only what the caller controls: `create:<body>`,
`confirm:<paymentId>`, `capture:<paymentId>:<body>`, `cancel:<paymentId>:<body>`,
`refund:<paymentId>:<body>`. A server-minted id in a hash makes every retry a
conflict, which is what the refund route did before.

## What the wire says, and where it is pinned

`test/wire-errors.test.ts` asserts the whole fixed body, key set included, for
every reachable code: `validation_failed` (a body that is not JSON, a body that
does not match, and a route-level 422 such as an unknown account), 
`no_eligible_connector`, `payment_declined` with `decline_code`,
`payment_not_found`, `amount_exceeds_capturable`, `invalid_transition`,
`idempotency_conflict`, `unauthorized`, and `internal_error` with the caller's
`x-request-id` echoed as `trace_id`. `forbidden` has no route that returns it
(nothing in this worker has a policy layer), so the test pins its taxonomy entry
instead.

`test/routes.test.ts` calls the routes that worked but were never covered:
confirm, cancel, connector account PATCH and test, routing simulate, webhook
endpoints, events, delivery replay, `POST /v1/tokens` (401 until U09) and the
inbound PSP route (500 until U10).

`test/idempotency.test.ts` is the concurrency suite: a direct claim on one key
by two writers, two parallel creates, two parallel captures, two parallel
refunds, a refund retry, a refund whose body changed, and a retry that finishes
a reservation a dead request left. The harness interleaves real requests: before
the fixes the same tests produced two payments, a second capture that reached
the PSP and answered 502, and two refunds.

## Next command

```
pnpm install && pnpm check
```

It runs from the repository root.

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
- **`worker-configuration.d.ts` is generated, never hand-edited.** `pnpm
  types:worker` runs `wrangler types` and then re-applies the two structural RPC
  namespace declarations, because the generated mapped types for `PaymentDO` and
  `RouterStatsDO` resolve to `error` under the type-aware lint. The bindings
  `wrangler types` cannot know (`TEST_MIGRATIONS`, `VAULT_KEY`, both supplied by
  `vitest.config.ts`) live in `apps/api/env-bindings.d.ts`, which merges into the
  generated `Env` and survives regeneration. `pnpm types:worker:check` fails if
  the declarations are missing.
- **Ledger and payments projections are best effort.** The DO's own storage is
  the record of record; a projection failure is logged and repaired by the next
  write instead of failing a committed payment.
- **`Projection` totals use SQLite INTEGER sums.** Fine for minor units in
  practice; a merchant trading beyond 2^63 minor units in one account would
  overflow.

## Follow-ups for U09 to U13

- **U09 vault**: landed. `POST /v1/tokens` seals a card in `VaultDO`; see the
  U09 section below for the shape and the two follow-ups it leaves.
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

# U12 status, analytics

`pnpm check` is green on `unit/U12`. Adds `src/analytics/**`,
`test/analytics/**`, the `scheduled` entry in `src/index.ts` and one cron
trigger in `wrangler.jsonc`. Every slice below is done.

## Slice status

1. Analytics Engine writes, **done**. One datapoint per payment attempt
   outcome, from `payments/authorize.ts`. The write swallows every failure with
   a log, so analytics can never fail or delay a payment.
2. Overview, **done**. `GET /v1/analytics/overview` aggregates real numbers over
   the requested window, scoped to the calling merchant.
3. R2 archive, **done**. The cron archives the day that just ended to
   `events/YYYY-MM-DD.ndjson`, idempotent by overwrite.
4. Tests, **done**. `test/analytics/datapoint.test.ts` (layout, bands, the
   authorized flag, one write, a throwing dataset), `overview.test.ts` (rates,
   volume, connector split, error class, window, merchant scoping, inverted
   window), `archive.test.ts` (line per event, re-run, empty day, scheduled
   day).

## Where the overview numbers come from

**D1, not Analytics Engine.** The reader is `payment_events` (its
`attempt_recorded` rows) joined to `payments`. Analytics Engine's only read path
is the SQL HTTP API, which needs an account id and an API token this worker does
not hold, so the dataset is write-only from here.

Definitions, so the dashboard and the API cannot disagree:

- `payments`: intents created in the window (`payments.created_at`).
- `authorized`: those intents with at least one attempt whose result is
  `authorized` or `captured`. `authorizationRate` is `authorized / payments`.
- `volume`: the intent amounts of the authorized intents, per currency. A
  declined payment is never volume; a manual capture counts at its intent
  amount.
- `byConnector[x].payments`: attempts on that connector account in the window,
  and `authorizationRate` is its authorized-or-captured share of them.
- `byErrorClass`: attempts carrying a `ConnectorError`, counted by
  `toPublicCode` (`payment_declined`, `connector_timeout`, …). An error payload
  the domain schema no longer decodes is counted as `unknown_error` instead of
  disappearing from the totals.

Both bounds are inclusive. A window whose `from` is after its `to` answers
zeroes rather than an error: the endpoint's declared error set has no validation
error, and an empty interval is the honest answer.

## Analytics Engine layout

`src/analytics/datapoint.ts` documents the positional schema: index 1 =
merchant; blobs = connectorAccountId, connector, method, currency, country,
amount band, outcome, error code, error tag, decline code; doubles = amount
minor, latency ms, authorized (0 or 1). Amount bands are minor units; currency
is its own blob, so a band is only meaningful next to it. Append to the layout,
never reorder: a reader queries `blob6`, `double2` and history rewrites itself.

## R2 archive

The `scheduled` handler computes the UTC day before the scheduled time and
writes `events/YYYY-MM-DD.ndjson`, one line per event as
`{"merchantId":…,"event":<PaymentEvent>}`, ordered by `occurred_at` then
`event_id`. **Idempotence is by overwrite**: the body is derived from D1 on
every run and written to the day's key, so a re-run converges on the same bytes
and never duplicates an event. A day with no events is archived as an empty
object, which records that the day was processed. Nothing is pruned.

## Deviations, with the reason

- **The datapoint is written in the DO, not also in the handlers.** The brief
  says "handlers and the DO"; only the attempt path holds an outcome, its error
  and its latency, and every handler command runs through the DO anyway, so a
  handler write would duplicate volume without adding a field.
- **`PaymentDeps` gained `metrics`**, wired in `src/durable-objects.ts`. Three
  lines in `payments/` are the smallest way for the DO to reach the dataset.
- **Writes and the archive share one file boundary**: `record.ts` owns the
  non-fatal write, `archive.ts` owns the bucket, `overview.ts` owns the reads.
- **`worker-configuration.d.ts` is untouched**: `METRICS`, `EVENTS` and `Env`
  were already declared, and `scheduled` types through `ExportedHandler<Env>`.

## Follow-ups

- `payment_events` has no index on `occurred_at` alone, so a day's archive scans
  the table. Add one when a day stops fitting in one query.
- Percentiles (p95 latency, decline distribution by band) need the Analytics
  Engine SQL API; the doubles and bands are already written for it.
- U08's note "replace the empty `AnalyticsGroup` payload with a query over
  `ledger_entries` and `payment_events`" is served: the overview reads
  `payment_events`, not `ledger_entries`, because ledger accounts answer
  balances and attempts answer rates.

# U09 status, vault and tokens

`pnpm check` is green on `unit/U09` at the commit that adds this file.
`POST /v1/tokens` is live on a publishable key and the card never leaves the
sealed envelope.

## Slice status

1. `VaultDO`, **done**. One instance per merchant (`idFromName(merchantId)`).
   SQLite table `tokens(token, merchant_id, ciphertext, iv, wrapped_dek,
   key_version, created_at)`, created in the constructor.
2. Key handling, **done**. `src/vault/keys.ts` reads `VAULT_KEK` as base64,
   requires 32 bytes, and fails with a typed `VaultKeyMisconfigured`. The boot
   check in `src/index.ts` turns that into a refused start, not a silent
   default.
3. Tokenization, **done**. `src/vault/http.ts` parses the card at the edge
   (`src/vault/card.ts`), mints a `tok_` id, and calls the DO through
   `src/vault/client.ts`. The response is `{ id }` only.
4. Internal detokenize, **done**. `detokenizeCard(env, merchantId, token)`
   returns the sealed `Card` for the merchant that minted it; anything else is
   `VaultTokenInvalid`.
5. Tests, **done**. `test/vault/tokens.test.ts` (7 cases) and
   `test/vault/keys.test.ts` (2 cases).

## Where the sealing code lives

`src/vault/envelope.ts` is the only AES-GCM implementation: `seal`, `open`,
`envelopeKey`, the `{v, iv, data}` codec and the base64 helpers, one fresh
96-bit IV per seal. `src/sealing.ts` (connector credentials) now calls it, so
there is a single cipher to review. The card path adds one layer on top: a
random 32-byte DEK seals the card JSON, and the KEK seals the DEK.

## What is green end to end

`POST /v1/tokens` with a `pk_` key, under `/health` and `/openapi.json` which
still pass, plus the existing payments e2e suite.

## Next command

```
cd /Users/macuser/Works/personal/zepay-wt/U09 && pnpm install && pnpm check
```

## Deviations, with the reason

- **Two secrets, `VAULT_KEY` and `VAULT_KEK`.** `VAULT_KEY` is the U08
  passphrase for connector credentials (SHA-256 then AES-GCM). `VAULT_KEK` is
  the card vault's base64 32-byte key with a `key_version` column. Unifying
  them would change the connector credential format and erase the version field
  the brief asks for; the merge is a follow-up once both rotations are decided.
- **The DO is per merchant, not per token.** The merchant is the isolation
  boundary everywhere else (D1 keys, routing, ledger), it makes "a token from
  another merchant is rejected" hold without a lookup, and rotation or erasure
  per merchant is one instance. The row also carries `merchant_id`, so a row
  copied into the wrong instance is still refused.
- **The response carries only `{ id }`.** `TokenCreateResponse` in
  `packages/api-spec` declares `id` alone. Brand and last4 are derived, stored
  and returned by the internal detokenize, and the wire contract stays as
  declared rather than changing another package from this unit.
- **The CVC is sealed with the rest of the card.** A later adapter request
  needs it. The vault is sandbox-only per SPEC §1; before any PCI scope, drop
  the CVC after the first authorization or mint single-use attempts.
- **`Idempotency-Key` is decoded and not replayed.** A retried tokenize mints a
  second valid handle for the same card, which costs nothing and leaks nothing.
  A replay record would have to live in `idempotency_keys`, whose `payment_id`
  column is not a token.
- **The payment engine still forwards the token.** `detokenizeCard` is the
  method the payment path calls; wiring it into an adapter request changes
  `src/payments/**`, which this unit does not own.

## Follow-ups

- Add `brand` and `last4` to `TokenCreateResponse` if the checkout renders
  them, so the client needs no detokenize.
- Rewrap on `key_version` change: read `wrapped_dek`, open with the retiring
  KEK, seal with the new one, bump the column.
- Decide the CVC retention rule before any PCI scope.
- `VaultDO` has no erasure RPC; a merchant delete must reach it.
## U11 status, workflows

`pnpm check` is green on `unit/U11` at the commit that adds this section.
Delayed capture, auto-void and refund reconciliation run as one
`ZepayWorkflow` class with three payload kinds. The step functions live in
`src/workflows/steps.ts` and every decision is in them; the class only
sequences steps and sleeps.

### What is covered, and where

The local dev runtime behind `@cloudflare/vitest-plugin` executes the class for
real, so both layers are tested:

- `test/workflows/steps.test.ts` calls the step functions directly. Delayed
  capture captures once and reports the second run as skipped. Auto-void picks
  only the authorization past the window, never the fresh or the captured one,
  and replays instead of voiding twice when the read model still shows the hold.
  Refund sync leaves a settled refund alone, settles a refund stranded without a
  PSP reference, and leaves a refund pending with `ConnectorUnavailable` in the
  outcome when the PSP is unreachable. The retry policy itself is asserted on
  `retryTransient`: two calls on a transient error, one on a decline.
- `test/workflows/flows.test.ts` starts real instances and waits for
  `status() === "complete"`: one `auto_void` run voids, one `delayed_capture`
  run captures, one `refund_sync` run settles and returns before its next pass,
  and a payload that is not a flow completes without doing anything. It also
  calls `startScheduledFlows`, the function the cron handler runs: one instance
  of each kind per five-minute bucket, the same bucket reported as duplicates,
  and a new pair in the next bucket.

Not covered anywhere, because the harness cannot produce the state: a refund
the PSP answers `pending` after a *successful* sync. The adapter and the DO path
for it are exercised only through `refundReference`-known syncs that answer
`succeeded`. The simulator's pending verdict needs a chaos failure rate above
zero at the moment the refund is requested, which cannot coexist with an
authorization on the same instance.

Two tests deliberately remove a connector account so the refund command dies
after recording the refund (that is the only reachable way to strand one). The
Durable Object's rejected RPC prints `uncaught exception` from workerd in the
test log; the tests pass and `pnpm check` exits 0.

### Wiring

`src/index.ts` exports the class from `src/workflows/entry.ts` (the stub file
`src/workflows.ts` is gone) and adds a `scheduled` handler that starts one
`auto_void` and one `refund_sync` instance per five-minute bucket through
`FLOWS.createBatch`. Instance ids allow letters, digits, `-` and `_` only, so the
bucket is spelled as epoch milliseconds; an ISO stamp is rejected with
`instance.invalid_id`. `wrangler.jsonc` gains
`"triggers": {"crons": ["*/5 * * * *"]}`. Nothing else changed outside
`src/workflows/**`, `test/workflows/**`, `src/payments/{protocol,engine}.ts` and
`NOTES.md`.

Nothing public schedules a delayed capture yet: `POST /v1/payments` has no
`captureAt` field, so the flow is started by whoever adds one (or by a future
`POST /v1/payments/:id/capture_at`). The payload shape is the contract.

### Deviations, with the reason

- **`src/payments/{protocol,engine}.ts` changed, which the scope list does not
  name.** Settling a pending refund needs a command the DO accepts, and the file
  list had no path for it. Two additive changes: a `syncRefund` command, and
  refund-reference persistence in the existing `attempt_references` table under
  `refund:<refundId>` (written by `refund` and by `syncRefund`).
- **The refund's PSP idempotency key is now `refund:<refundId>`, not the
  caller's `Idempotency-Key`.** The reconcile path has to re-send the refund
  request when the PSP never answered the first one, and it can only do that
  safely if both calls carry the same PSP-side key. The DO's own idempotency
  table still keys on the caller's header.
- **`syncRefund` re-requests the refund when no reference is stored.** A refund
  recorded but never confirmed has no PSP handle to poll, so the only move that
  converges is asking the PSP again under the refund's key.
- **Sleeping until a past capture time is skipped.** The runtime answers "You
  can't sleep until a time in the past, time-traveler" and errors the instance;
  a late alarm, a restart or a replayed run all arrive that way.
- **Auto-void selects on `payments.updated_at`.** A payment still in
  `requires_capture` has not moved since its authorization, so the projection
  timestamp is the authorization instant. The projection is best effort, so each
  candidate is re-read through its DO before anything is voided, and the command
  key `auto-void:<paymentId>` replays a previous void.
- **The sweep is best effort per payment.** A payment the PSP refuses is
  reported as `failed` in the instance output and the sweep continues; the next
  cron tick retries it. Aborting the sweep would let one bad payment stop every
  other expiry.

### Follow-ups

- **Refund reconciliation has no trigger from the API.** The cron sweep is the
  only path; a refund that goes pending right after a request waits up to five
  minutes. Start the instance from `POST /v1/refunds` when that endpoint grows
  the wiring.
- **A refunded `pending` that never settles is retried five times, then left
  for the next cron tick**, which starts a new instance with the next round
  number. Nothing alerts on a refund that has been pending for hours; that is
  the analytics unit's surface.
- **`partial capture` is out of the auto-void sweep.** Only `requires_capture`
  is selected; a `partially_captured` hold that outlives the window keeps
  whatever is left on hold.
# U10 status, webhooks in, out, queues and replay

`pnpm check` is green on `unit/U10` at the commit that adds this file.

## Slice status

1. **Inbound route, done.** `POST /webhooks/:connector/:connectorAccountId`
   resolves the account, opens its credentials, verifies the raw body with the
   connector, enqueues each normalized event on `PSP_EVENTS`, and answers 202.
   A bad signature, an unknown account, a connector that does not match the
   path, and a disabled account all answer the same 401 body, so the route
   leaks no account existence.
2. **Batched Adyen, done.** `notificationItems` is split into single-item
   payloads before `parseWebhook`, because the adapter normalizes exactly one.
3. **Ack and drop, done.** A payload the adapter rejects as
   `ConnectorUnexpectedResponse` is acknowledged with 200 and logged; a
   transport failure answers 503 so the provider retries the whole batch.
4. **Apply once, done.** The queue consumer resolves the PSP reference through
   `payment_references` and calls `PaymentDO.applyEvent`, which plans the
   missing steps from the current fold, applies them through `transition`, and
   records the neutral `eventId` in a DO-local `webhook_events` table. A
   redelivery finds the step plan empty or the id recorded.
5. **Outbound, done.** Every commit that produces a merchant-facing event
   inserts one delivery row per subscribed endpoint and enqueues it. The
   consumer signs `<timestamp>.<raw body>` with HMAC-SHA256 in
   `zepay-signature: t=…,v1=…`, records status and attempt count in D1, and
   retries with capped exponential backoff (5s doubling, 300s cap).
6. **DLQ, done.** `zepay-webhooks-out` has `max_retries: 5` and
   `dead_letter_queue: zepay-webhooks-dlq`; the DLQ consumer marks the stored
   delivery `failed` once the platform gives up.
7. **Replay, done.** `POST /v1/webhook_deliveries/:id/replay` writes a new
   delivery row linked by `replay_of`, is idempotent per `Idempotency-Key` via
   the `(endpoint_id, request_key)` unique index, and enqueues only the row it
   created.
8. **Tests, done.** `apps/api/test/webhooks.test.ts`: accept, tampered body,
   wrong secret, missing header, unknown account, mismatched connector,
   unmodelled payload acked 200, Adyen batch split, apply once plus redelivery,
   unknown reference dropped, signed delivery logged, backoff then DLQ, replay
   idempotency.

## Deviations, with the reason

- **`packages/api-spec/src/psp-webhooks.ts` declares the payload as
  `asText({ contentType: "application/json" })`.** As declared it registered
  only `text/plain`, so every real provider body and every test body was
  answered 415 before reaching a handler. This is the one file outside
  `apps/api` that had to change.
- **Attempt references are projected into D1 (`payment_references`).** The DO
  keeps the reference per attempt but a DO is keyed by payment id, so an
  inbound event carrying only a PSP reference cannot find its payment any other
  way. The projection runs in `persist.project`, next to the other read models,
  and is best effort like them.
- **The connector cache moved to `src/connectors/cache.ts`.** The route and the
  DO share one instance per account, which the simulator needs.
- **`PaymentDeps` carries `webhooksOut`.** The commit path is the one place
  that sees every state change, so the delivery enqueue lives there. A unit that
  builds `PaymentDeps` elsewhere must pass the queue.
- **A refund webhook is matched by pending refund amount, not by reference.**
  `connector.refund`'s `refundReference` is not stored on the refund, so a
  refund event is settled only when exactly one pending refund of the same
  amount exists; two identical pending refunds are recorded and left alone
  rather than guessed at.

## Follow-ups

- Project `refundReference` (a `refund_recorded` field plus a
  `refund_references` index) so a refund webhook resolves exactly.
- Put a deadline on the outbound `fetch`; a hung merchant endpoint holds a
  queue consumer until the platform's wall-clock limit.
- The pool harness reports retried messages without their `delaySeconds`, so
  the backoff schedule is asserted on the pure `backoffSeconds` function; the
  consumer test asserts the retry itself.
- A delivery row whose queue send died after its insert stays `pending` with no
  message. A sweeper for old `pending` rows without an attempt would close it;
  replay covers it by hand today.
# U08b status, exact idempotency and wire coverage

`pnpm check` is green on `unit/U08b`. The two defects the U08 verifier measured
live are fixed and pinned by tests that reproduce them: two parallel creates
with one key minted two payments, and a same-key same-body refund retry answered
409 because the hash folded in the per-request refund id. A third defect the
same suite found is fixed too: the DO's idempotency read and write straddled the
connector await, so two concurrent captures both reached the PSP and two
concurrent refunds recorded two refunds.

Mechanism, in "How idempotency is exact" above. Coverage, in "What the wire
says, and where it is pinned". `worker-configuration.d.ts` is generated again:
`pnpm types:worker` regenerates and re-applies, `pnpm types:worker:check`
verifies.

Not done, on purpose: `forbidden` is reachable in the taxonomy but no route
returns it, and there is no policy layer to make it reachable. A refund command
still mints its `refundId` before the DO decides; the id is a name, not a side
effect, and the DO reads its idempotency row before it uses the id, so the
minted-but-unused id costs nothing.

# U15b status, the shadowed cron and the 3DS capture

`pnpm check` is green on `unit/U15b` at the commit that adds this section.

## The capture 500

A capture of a payment whose 3DS challenge completed by webhook answered
`internal_error` because nothing settled the attempt. `authorize` records an
attempt with the provider's answer already in hand, so an API-driven
authorization reads `authorized` from the start. A 3DS authorization answers
`requires_action`, so the attempt is recorded `pending`, and the webhook that
later reports `authorized` planned `complete_action` and `authorize_payment`
but no step that touched the attempt. The payment reached `requires_capture`
holding the money while its only attempt still said `pending`. `capture`
resolves the provider reference from an attempt whose result is `authorized` or
`captured`, found none, and died, and a defect at the HTTP edge is the
`internal_error` 500. The apply plan now settles the last attempt from
`pending` to `authorized` before it authorizes (`src/webhooks/apply.ts`), so the
hold and the attempt agree. The settlement re-records the attempt, which is why
the log gains a second `attempt_recorded` after `action_completed`. The attempt
is upserted by id, and `record_attempt` is the only command that writes one.

## Where the refusal was, and what the simulator does now

A merchant capture of that 3DS hold used to reach the connector and answer `502
connector_invalid_request`. The simulator keeps its own world and refused
`capture` while a `pendingAction` was open, and nothing in the connector
protocol lets Zepay tell it the cardholder finished. The signed webhook only
reaches Zepay. So the simulator, not the capture path, was what refused.

The sandbox no longer keeps a challenge it cannot close. A real PSP learns the
cardholder's answer from the issuer. The simulator has no issuer and no call
that reports the answer, so a caller that reaches for the hold it left behind
has come back from the challenge, and that return is the only completion signal
there is: `capture` and `sync` on a payment with an open challenge clear the
pending action and report the hold as authorized
(`packages/connectors/src/simulator/state.ts`, `challengeCompleted`). The
capture then proceeds, so a merchant capture of a challenge-completed hold
settles `requires_capture` to `succeeded` end to end.

The refusal survives for every case that was never about the challenge. A
canceled payment, an unknown reference, a currency mismatch, and an amount that
is not positive or exceeds what is left of the hold all still answer
`ConnectorInvalidRequest`, and a refused capture is checked before the save, so
it leaves the challenge open. `authorize` still replays `requires_action` for
the same idempotency key and still completes the action on a new one.

## The cron that never ran

`wrangler.jsonc` carried `"triggers"` twice: `10 0 * * *` near the top and
`*/5 * * * *` lower down, added by two parallel units. The parser keeps the last
one, so the daily archive never fired and nothing reported it. There is one
block now, holding both expressions. `test/wrangler-config.test.ts` reads the
file as text and fails on a repeated key inside the same object, which a
`JSON.parse` cannot do because it silently keeps the last one, then pins both
cron expressions on that single block. Adding the duplicate back fails both
tests. It was proved that way and restored.

# U15d status, the sandbox closes its own challenge

`pnpm check` is green on `unit/U15d` at the commit that adds this section.

The capture after a 3DS challenge is now the full story: a card payment with a
`3ds` token answers `requires_action`, the signed simulator webhook plus the
queue settles the attempt and the hold, `POST /v1/payments/:id/capture` answers
`200`, and the payment reaches `succeeded` with the money on the ledger.
`test/three-ds.test.ts` pins the state, the attempt result, the event log
(`payment_authorized` then `payment_captured`) and the three ledger nets.

Why the sandbox closes the challenge on its own, and what it still refuses, in
"Where the refusal was, and what the simulator does now" above.
`packages/connectors/test/simulator.test.ts` pins the capture transition, the
sync answer, and the over-capture that leaves the challenge open.
