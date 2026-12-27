# Zepay — payment orchestration on Cloudflare, built with Effect

## 1. Who it is for, what hurts

- **For, first:** solo sellers and small teams who sell online, with their own
  app or with only a payment page to share (ADR 0011). They have no payments
  engineer. Bigger businesses can use Zepay, but they do not decide what comes next.
- **Pain today:** taking cards and mobile money in several countries means an
  account, an integration and a dashboard for each provider. When one is down, the
  sale is lost and nobody notices. Mobile money does not renew by itself, so
  subscriptions are chased by hand. Knowing who has paid means storing every
  webhook.
- **What it is:** an open payment orchestrator (category: Hyperswitch, Primer,
  Spreedly). One API, one error model, one webhook format, one ledger, smart
  routing across PSPs, running entirely on Cloudflare's edge.
- **What it is not:** not a PSP or acquirer (it never holds funds), not a
  merchant of record, not a fraud/risk engine (it exposes hooks for one), not a
  PCI-certified card vault in v1 (the vault is designed for it, sandbox only).

## 2. Ambition (beyond a Hyperswitch clone)

1. **Predictable errors as a product feature.** Every outcome — success, decline,
   PSP outage, our own bug — maps to a closed, documented, versioned taxonomy.
   The API never returns an unclassified error. The dashboard shows errors by
   class, and routing reacts to them.
2. **Self-driving routing.** A success-rate bandit (Thompson
   sampling per connector × method and network × currency × country × amount band) with
   automatic circuit breaking and cascade retries on retryable failures only.
3. **Edge-native consistency.** One Durable Object per payment = a single-writer
   state machine. Idempotency is exact, not best-effort.
4. **Deterministic simulation.** A built-in `simulator` connector driven by
   magic amounts/cards and seeded randomness, plus a chaos mode that injects
   PSP latency/outages, so routing and retries are testable end to end.
5. **Effect everywhere.** Backend on Effect v4 (`effect@4.x`,
   `@effect/platform-cloudflare`), console and payment page in React
   (Base UI, ReUI, Tailwind), one shared Schema package, a typed client
   derived from the HttpApi definition.

## 3. Architecture (Cloudflare)

| Concern | Cloudflare primitive | Notes |
|---|---|---|
| Public API | Worker (`apps/api`) with Effect `HttpApi` | Versioned `/v1`, OpenAPI generated from the HttpApi |
| Payment state | Durable Object `PaymentDO` (SQLite storage) | One per payment id; state machine + event log + idempotency table |
| Merchant config, API keys, connector accounts, routing rules | D1 (`zepay`) + KV cache | KV is a read-through cache, D1 is the source of truth |
| Routing stats | Durable Object `RouterStatsDO` per merchant (+ Analytics Engine for history) | Beta(α,β) counters per routing key, circuit breaker state |
| Card vault | Durable Object `VaultDO` + AES-GCM envelope encryption; key from Secrets | Tokens `tok_…`; PAN never logged, never in D1 |
| Outbound webhooks | Queue `webhooks-out` + DLQ | HMAC-SHA256 signed, exponential backoff, delivery log in D1 |
| Inbound PSP webhooks | Worker route `/webhooks/:connector/:accountId` → Queue `psp-events` | Verified per connector, normalized, applied to the PaymentDO |
| Long-running flows | Workflows (via `CloudflareWorkflowEngine` where possible) | delayed capture, auto-void of stale authorizations, refund sync, payout reconciliation |
| Ledger | D1 double-entry tables | Every state change posts balanced entries; invariants tested |
| Audit archive | R2 `zepay-events` | Daily NDJSON of all payment events |
| Console | `apps/console` React SPA served by Workers static assets | Merchant console |
| Hosted checkout | `apps/checkout` React SPA, served by Workers static assets | Card form posts to vault, never to the merchant |
| Observability | `CloudflareTracer`, Effect spans, structured logs | Trace id on every error response |

### Monorepo

```
packages/domain       Schemas: Money, Currency, ids, PaymentIntent, events, errors (the taxonomy)
packages/connectors   Connector interface + adapters: simulator, stripe, adyen, checkout, paystack, flutterwave
packages/core         Payment state machine (pure), routing engine (pure), retry policy, ledger posting (pure)
packages/api-spec     HttpApi definition (groups, endpoints, error schemas) — shared by server and client
packages/sdk          Clients for JavaScript and Effect, and the `zepay` command: `init`, `push`
                      and `pull` keep products, prices, providers and the routing goal in
                      `zepay.config.ts` (ADR 0010)
apps/api              Worker: HttpApi handlers, DOs, Queues consumers, Workflows, D1 repos, migrations
apps/console          React merchant console
apps/checkout         React payment page
```

Pure logic (state machine, routing, ledger posting, error mapping) lives in
`packages/core` with no Cloudflare imports, so it is unit-tested fast and
property-tested.

## 4. Domain

- **Money:** integer minor units (`bigint`-safe `Schema`), ISO-4217 currency
  with per-currency exponent (JPY 0, KWD 3, XOF 0, NGN 2…). No floats anywhere.
- **Ids:** branded, prefixed, sortable: `pay_`, `att_` (attempt), `ref_`,
  `mer_`, `ca_` (connector account), `tok_`, `evt_`, `whk_`, `key_`.
- **PaymentIntent** states:
  `requires_payment_method → requires_confirmation → processing →
   (requires_action) → requires_capture → succeeded`, plus `failed`,
  `canceled`, `partially_captured`. A soft-declined off-session payment waits
  in `recovering` between the planned tries of its recovery. Refunds: `pending → succeeded | failed`.
- **PaymentAttempt:** one per connector try. An intent has 1..N attempts; the
  cascade creates a new attempt per failover.
- **Events:** every transition appends an immutable `PaymentEvent` (event-sourced
  inside the DO); the intent is a fold over events.
- **Capture modes:** automatic, manual (with partial + multiple capture).
- **Payment methods v1:** card (vault token), mobile money (MTN/Orange/M-Pesa via
  Paystack/Flutterwave), bank transfer, wallet redirect (generic redirect flow).
- **3DS / redirects:** `requires_action` with a typed `NextAction`
  (`redirect_to_url`, `display_otp`, `await_mobile_confirmation`).

## 5. Error model (the core promise) — see ADR 0002

All errors are `Schema.TaggedError` classes in `packages/domain/src/errors`.
Three layers, each a **closed union**:

1. **`ConnectorError`** (what an adapter may fail with):
   `ConnectorDeclined{ declineCode: DeclineCode, rawCode, rawMessage }`,
   `ConnectorTimeout`, `ConnectorUnavailable{ status }`, `ConnectorRateLimited{ retryAfterMs }`,
   `ConnectorAuthFailed`, `ConnectorInvalidRequest{ field? }`,
   `ConnectorUnexpectedResponse{ status, bodySnippet }`.
   Adapters MUST map every PSP response into one of these. `DeclineCode` is a
   closed enum (`insufficient_funds`, `do_not_honor`, `expired_card`,
   `incorrect_cvc`, `fraud_suspected`, `authentication_required`,
   `card_not_supported`, `currency_not_supported`, `limit_exceeded`,
   `lost_or_stolen`, `processing_error`, `generic_decline`). Each adapter has a
   mapping table with a test per row.
2. **`PaymentError`** (domain, what core/API may fail with): `InvalidTransition`,
   `IdempotencyConflict`, `AmountExceedsCapturable`, `PaymentNotFound`,
   `NoEligibleConnector`, `AllConnectorsFailed{ attempts }`, `VaultTokenInvalid`,
   `MerchantNotFound`, `Unauthorized`, `Forbidden`, `ValidationFailed{ issues }`,
   `RateLimited`, `ConfirmationRequired`, `ConfirmationCodeInvalid`.
3. **`ApiError`** (wire): every `PaymentError` has an `HttpApiSchema` status
   annotation and a stable public `code` (`payment_declined`,
   `idempotency_conflict`, …). Body shape is fixed:
   `{ error: { type, code, message, decline_code?, retryable, attempt_id?, trace_id, doc_url } }`.

Rules:
- Every error carries `retryable: boolean` derived from its tag (one function,
  exhaustive `switch`, tested). Routing/cascade only retries `retryable` errors
  and never retries a `ConnectorDeclined` unless the decline code is
  `processing_error`.
- Defects (bugs, `die`) are caught once at the HTTP edge → `internal_error`
  500 with `trace_id`, logged with full cause. No `throw` in app code;
  no `catchAll` that swallows into `unknown`.
- `Effect.fn.Return<A, E>` signatures on every exported function so the error
  channel is visible in types. Error channel `never` is asserted in tests for
  pure functions.
- The taxonomy is published at `GET /v1/errors` and in `docs/errors.md`
  (generated from the schemas, checked in CI for drift).

## 6. Routing — see ADR 0007

Pipeline per attempt (pure function in `packages/core/routing`):
1. **Eligibility:** connector accounts that support method × currency × country
   × capture mode and are not circuit-open.
2. **Success-rate bandit:** Thompson sampling over Beta(α,β) per routing key, with
   exploration floor and decay. Random source injected (seeded in tests). When the
   merchant chose Balanced, the provider's fee is weighed too.
3. **Cascade:** on a retryable failure, next connector in the ranked list, up to
   `maxAttempts` (default 3) and within a total time budget.
4. **Circuit breaker:** per connector account: open after N consecutive
   `ConnectorUnavailable|Timeout` in window, half-open probe after cooldown.

Every decision is recorded on the attempt as a `RoutingDecision` (candidates,
scores, reason) and shown in the dashboard: "why did this payment go
to Adyen?" is always answerable.

## 7. API surface (v1)

Auth: `Authorization: Bearer sk_test_…|sk_live_…` (hashed in D1); publishable
`pk_` keys for checkout. `Idempotency-Key` header required on all POSTs.
A key sees and changes only what belongs to its own mode, test or live; anything
from the other mode is not found (ADR 0010).

- `POST /v1/auth/confirmation` emails a signed-in browser a 6-digit code, and
  `PUT /v1/auth/confirmation` takes it (ADR 0014).
- `PUT /v1/auth/mode` (a signed-in browser moves to `live` or `test`; live needs
  an active live key)
- `POST /v1/payments` create (optionally `confirm: true`)
- `GET /v1/merchant` (the key's merchant: name, country, test/live
  mode, and `live`, whether live is turned on),
  `PATCH /v1/merchant` (rename it; 1 to 60 characters). `named` is false while
  the business still has the name taken from its sign-up email. A seller who
  signs up gets a simulator account, used by test payments only
- `GET /v1/payments/:id`, `GET /v1/payments` (cursor pagination, filters by state,
  group, currency, connector account, payment method and date; search by id,
  description, amount or shopper email; each payment says what was refunded)
- `GET /v1/payments/counts` (per outcome group, same filters as the list)
- `POST /v1/payments/:id/confirm | capture | cancel`
- `POST /v1/refunds`, `GET /v1/refunds/:id`, `GET /v1/refunds/counts`
- `POST /v1/checkouts` (`productId`: an ID, a product's key such as `pro`, or
  `pro.monthly` with a price's key; the app's own `user.id`, and optionally
  `priceId`, `user.email` and `returnUrl`; answers the payment page's `url`,
  good for 24 hours; ADR 0009)
- `GET /v1/public/products/:id/quote` and `POST …/pay` (no key; `checkout` and
  `checkoutId` tie the page to a checkout, which decides the user ID and the
  email; the product decides test or live)
- `GET /v1/access/:userId` (the products this user can use now: a purchase from
  the moment it is fully paid until fully refunded; a subscription until the
  period paid for ends, or through grace after a missed renewal. Test and live
  payments never mix. A payment the merchant creates itself counts when its
  metadata has `user_id` and `product_id`; ADR 0009)
- `POST /v1/tokens` (pk key; card → `tok_`)
- `GET|POST|PATCH /v1/connector_accounts` (the mode picks the provider's sandbox
  or live host; keys from the wrong side are refused; new or changed keys are checked with
  the provider before anything is saved, where the provider offers a way to)
- `DELETE /v1/connector_accounts/:id` (only an account no payment, refund or
  payout ever used; otherwise turn it off)
- `POST /v1/connector_accounts/:id/test` (asks the provider again about the
  stored keys: `ok`, `checked` and `latencyMs`)
- `GET|PUT /v1/routing` (rules + split + bandit settings), `POST /v1/routing/simulate`
- `GET|POST /v1/webhook_endpoints`, `GET /v1/events`
- `GET /v1/products`, `GET /v1/products/:id` (each with its active prices, cover
  picture and money taken). A product and a price may have a `key`, the name the
  merchant's code calls them by: lowercase letters, digits and hyphens, unique
  in one mode. A new price with a key takes the place of the active one that has it
- `GET /v1/subscription_counts` (per state, and monthly revenue; same search and product filter as the list)
- `GET /v1/subscriptions`, `GET /v1/subscriptions/:id` (each with its product; the
  list searches subscriber email and product name, filters by product and, with
  no state, leaves out only subscriptions never paid; the detail lists every
  payment)
- `GET /v1/errors` (taxonomy)
- `GET /v1/analytics/overview` (auth rate, money taken by day and by payment method, by
  connector, by error class)
- `POST /webhooks/:connector/:connectorAccountId` (PSP inbound)
- `GET /openapi.json`

A shopper whose email is known gets one receipt for each paid payment. A test
payment says `Test:` in the subject and goes only to the merchant's own email,
never to the shopper's; without one, nothing is sent.

## 8. Dashboard (Effect UI)

Pages: Overview (auth rate, volume, error classes, connector health), Payments
(list + detail with attempt timeline, routing decision, event log, ledger
entries), Refunds, Connectors (add/test/enable), Routing (rule editor, split,
bandit, **simulator**: run 1,000 simulated payments with chaos and watch routing
adapt), Webhooks (endpoints, deliveries, replay), Errors (taxonomy browser),
API keys. Uses `Query` for data, typed SDK for calls. Error states render from
the typed error union — no generic "Something went wrong".

## 9. Quality bar

- TypeScript strict + `exactOptionalPropertyTypes`; Oxlint with
  `@cloudflare/oxlint-config`; `tsc --noEmit` per package.
- Tests: `@effect/vitest` for pure packages; `@cloudflare/vitest-pool-workers`
  for the Worker, DOs, Queues; property tests (`effect/testing/FastCheck` or the
  Effect-bundled arbitrary) for money, state machine, ledger balance, routing.
- `pnpm check` = lint + typecheck + test, must be green before every commit.
- No real PSP calls in tests: adapters are tested against recorded fixtures via
  a mocked `HttpClient` layer.
