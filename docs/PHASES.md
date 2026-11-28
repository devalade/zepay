# Build phases

Each phase is one OpenCode run. A phase is done only when `pnpm check`
(lint + typecheck + test) is green and the work is committed. Do not start
work from a later phase.

## Phase 0 — Scaffold
- pnpm workspace with the packages/apps from SPEC §3. Node ≥ 22.18.
- `effect@4.1.7`, `@effect/platform-cloudflare@4.1.7`, `@effect/vitest` matching
  v4, `vitest`, `typescript`, `wrangler`, `@cloudflare/workers-types`,
  `@cloudflare/vitest-pool-workers`.
- Root `tsconfig.base.json`: strict, `exactOptionalPropertyTypes`,
  `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, ESM, project references.
- Lint: `node ~/.agents/skills/agentic-alade/scripts/setup-lint.mjs --baseline`
  (do NOT hand-write oxlint config). Then `node ~/.agents/skills/agentic-alade/scripts/verify-lint-fixture.mjs`.
- Root scripts: `lint`, `typecheck` (tsc -b or per package `tsc --noEmit`), `test`,
  `check` (= all three).
- `apps/api`: `wrangler.jsonc` with bindings declared (D1 `DB`, KV `CACHE`,
  DO `PAYMENT`/`ROUTER_STATS`/`VAULT`, Queues `WEBHOOKS_OUT`/`PSP_EVENTS`, R2
  `EVENTS`, Analytics Engine `METRICS`, Workflows), a `GET /health` HttpApi
  endpoint returning `{ ok: true, version }`, and one pool-workers test hitting it.
- `apps/dashboard` + `apps/checkout`: Vite vanilla-ts + `@effect/ui` pinned to
  one pkg.pr.new SHA (resolve `main` to a concrete SHA and pin it), one
  component rendering, one `@effect/vitest` + happy-dom test.
- One trivial test per package so `pnpm check` exercises everything.

## Phase 1 — Domain + error taxonomy (`packages/domain`)
- Money/Currency (ISO-4217 table with exponents), branded prefixed ids (ULID-based,
  generator as a service so tests are deterministic).
- PaymentIntent, PaymentAttempt, Refund, PaymentMethod, NextAction, PaymentEvent schemas.
- Full error taxonomy per SPEC §5 incl. `DeclineCode`, `isRetryable`
  (exhaustive), `toPublicCode`, `httpStatus`.
- Script `pnpm errors:docs` generating `docs/errors.md`; a test fails on drift.
- Property tests: money arithmetic never mixes currencies, never goes negative
  where disallowed, round-trips through Schema encode/decode.

## Phase 2 — Core: state machine + ledger (`packages/core`)
- Pure `transition(intent, command) → Effect<[intent, events], PaymentError>` for
  create/confirm/authorize/requireAction/capture(partial, multiple)/cancel/fail/refund.
- `fold(events) → intent` (event sourcing); property test: fold(events of any valid
  command sequence) equals stepwise state.
- Double-entry ledger posting per event; property test: every posting balances,
  per currency.

## Phase 3 — Connector framework + adapters (`packages/connectors`)
- `Connector` service interface: `authorize`, `capture`, `void`, `refund`,
  `sync`, `verifyWebhook`, `parseWebhook`, `capabilities`. All methods return
  `Effect<_, ConnectorError, HttpClient>`.
- `simulator` connector: magic amounts/cards (e.g. amount ending 0002 → decline
  insufficient_funds, 0500 → unavailable, 0408 → timeout, 3DS card → requires_action),
  seeded latency, chaos config (failure rate, outage windows).
- Adapters: stripe, adyen, checkout, paystack, flutterwave — each with a decline
  mapping table, request/response Schemas, webhook verification, and fixture tests
  using a mocked HttpClient layer (no network).

## Phase 4 — Routing engine (`packages/core/routing`)
- Eligibility, rule DSL (Schema-validated JSON), weighted split, Thompson sampling
  (injected seeded RNG), circuit breaker, cascade planner, `RoutingDecision`.
- Tests: rules precedence, split distribution within tolerance over 10k seeded
  runs, bandit converges to the better connector, breaker opens/half-opens,
  cascade never retries non-retryable errors.

## Phase 5 — API worker: payments end to end (`packages/api-spec`, `apps/api`)
- HttpApi definition with all v1 groups/endpoints + error schemas with status
  annotations; OpenAPI at `/openapi.json`.
- D1 migrations (merchants, api_keys hashed, connector_accounts encrypted creds,
  routing_configs, refunds index, payments index, ledger, webhook_endpoints,
  webhook_deliveries). Repos as Effect services.
- Auth middleware (`HttpApiMiddleware`), idempotency (stored in PaymentDO; same key
  + different body → `IdempotencyConflict`).
- `PaymentDO`: owns intent + events + attempts; executes routing + cascade via
  connectors; `RouterStatsDO` updates.
- Edge error handler per ADR 0002.
- Pool-workers tests: create→confirm→capture→refund with simulator; cascade on
  simulated outage; idempotent replay; every error code reachable returns the
  fixed body shape.

## Phase 6 — Vault, webhooks, workflows, analytics
- `VaultDO` tokenization with AES-GCM envelope encryption, `POST /v1/tokens`.
- Inbound PSP webhooks → `PSP_EVENTS` queue → PaymentDO.
- Outbound webhooks: signed, Queue with backoff + DLQ, delivery log, replay endpoint.
- Workflows: delayed capture, auto-void stale authorizations, refund sync.
- Analytics Engine writes + `/v1/analytics/overview`; R2 daily event archive.
- `packages/sdk` typed client from api-spec.

## Phase 7 — Dashboard (Effect UI)
- All pages in SPEC §8 using `@effect/ui-kit` and the SDK; routing simulator page
  runs simulated traffic and charts per-connector share and auth rate.
- Clean, dense, product-grade look: one UI font, one accent color, no gradients
  or glow. Error states rendered per error tag.

## Phase 8 — Hosted checkout (Effect UI) + seed + deploy prep
- Checkout page (card + mobile money), posts card to vault with `pk_` key,
  handles `requires_action`.
- `pnpm seed`: realistic messy data via the simulator (thousands of payments,
  mixed currencies NGN/GHS/KES/XOF/EUR/USD, declines, refunds, outages).
- README with local dev, deploy steps (`wrangler d1 create`, queues, secrets).

## Unit DAG (for pstack Orchestrate)

Phases above are the content; these are the parallel work units. A unit may
start when every unit in `needs` has landed on `main`.

| id | unit | needs | writes |
|---|---|---|---|
| U00 | Phase 0 scaffold (pilot) | — | everything |
| U01 | Phase 1 domain + error taxonomy | U00 | packages/domain, docs/errors.md |
| U02 | Phase 2 state machine + ledger | U01 | packages/core/src/payment, packages/core/src/ledger |
| U03 | Connector interface + simulator + mocked HttpClient test kit | U01 | packages/connectors/src/{Connector,simulator,testkit}* |
| U04 | Phase 4 routing engine | U01 | packages/core/src/routing |
| U05 | api-spec HttpApi definition + OpenAPI | U01 | packages/api-spec |
| U06a–e | Adapters: stripe, adyen, checkout, paystack, flutterwave (one unit each) | U03 | packages/connectors/src/<name>/ only |
| U07 | sdk typed client | U05 | packages/sdk |
| U08 | API worker: D1, auth, idempotency, PaymentDO, RouterStatsDO, edge errors, e2e tests | U02 U03 U04 U05 | apps/api |
| U09 | Vault + tokens endpoint | U08 | apps/api/src/vault |
| U10 | Webhooks in/out + queues + DLQ + replay | U08 | apps/api/src/webhooks |
| U11 | Workflows: delayed capture, auto-void, refund sync | U08 | apps/api/src/workflows |
| U12 | Analytics Engine + overview endpoint + R2 archive | U08 | apps/api/src/analytics |
| U13 | Dashboard (Effect UI) | U07 U08 | apps/dashboard |
| U14 | Hosted checkout (Effect UI) | U07 U09 | apps/checkout |
| U15 | Seed + README + deploy prep | U10 U11 U12 U13 U14 | scripts/seed*, README.md |

Shared-file rule: `apps/api/src/main.ts` / `wrangler.jsonc` / `package.json`
wiring for U09–U12 is touched by several units. Each unit adds its wiring in a
small final commit; the coordinator lands them one at a time and a conflict
becomes a fix unit.
