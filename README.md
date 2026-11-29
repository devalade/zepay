# Zepay

Payment orchestration on Cloudflare, built with Effect. One API, one error
taxonomy, one webhook format, one ledger, and routing across several payment
providers.

## Who it is for, and what hurts

**For** an online business taking 1,000 to 1,000,000 payments a month across
several markets (the design targets Africa, the EU and the US at once), and the
platform or payments engineer who owns checkout and reconciliation.

**What hurts today.** Every provider is integrated by hand. Each one answers
errors in its own shape, so retries, failover and the sentence a customer reads
are guesswork. When one acquirer degrades, nobody routes around it until finance
notices missing revenue. Refunds, webhooks, idempotency and reconciliation get
rebuilt once per provider, and each rebuild is the one that drifts.

**What this is.** An open payment orchestrator: one versioned HTTP API, a closed
error taxonomy that every outcome maps into, one signed webhook format, a
double-entry ledger, and a router with merchant rules, a seeded volume split, a
success-rate bandit and per-account circuit breakers. It runs as a Cloudflare
Worker with a Durable Object per payment, D1 for merchant state and read models,
Queues for webhooks, Workflows for long-running flows, R2 for the event archive
and Analytics Engine for attempt metrics.

**What this is not.** Not a payment service provider or acquirer, so it never
holds funds. Not a merchant of record. Not a fraud or risk engine (it exposes
the hooks for one). Not a PCI-certified card vault in v1: the vault is built for
that shape, and it is sandbox-only until the retention decisions in
`apps/api/NOTES.md` are settled.

The caller-visible promise is the error model. Every failure is a
`Schema.TaggedError`, carries a stable `code`, a `retryable` flag, a `trace_id`
and a `doc_url`, and is published at `GET /v1/errors` and in
[`docs/errors.md`](docs/errors.md). There is no path that returns an
unclassified error.

## Architecture

```
merchant (sk_ key) ─┐
                    ├─> apps/api  (Worker, Effect HttpApi)  /v1/** + /webhooks/:psp/:account
checkout (pk_ key) ─┘        │
                             ├─ D1            merchants, keys, connector accounts, payments,
                             │                refunds, ledger, event read models, deliveries
                             ├─ PaymentDO     one per payment: state machine, event log, idempotency
                             ├─ RouterStatsDO one per merchant: Beta stats, circuit breakers
                             ├─ VaultDO       one per merchant: sealed card tokens
                             ├─ PSP_EVENTS    queue ──> PaymentDO.applyEvent
                             ├─ WEBHOOKS_OUT  queue + DLQ ──> signed delivery to the merchant
                             ├─ scheduled     R2 archive of the previous UTC day
                             └─ scheduled     Workflows: delayed capture, auto-void, refund sync

apps/dashboard   Effect UI console (live SDK, or ?mock=1)
apps/checkout    Effect UI hosted card and mobile money checkout
```

Every attempt records the routing decision that produced it: candidate list,
scores, the rule that matched and the reason. "Why did this payment go to that
account?" is answered from the payment itself, not from logs.

## Repository layout

| Path | What lives there |
| --- | --- |
| `packages/domain` | Money, ids, `PaymentIntent`, events, the closed error taxonomy |
| `packages/core` | Pure payment state machine, ledger posting, router, retry policy |
| `packages/connectors` | Connector interface, the simulator, five PSP adapters, fixtures |
| `packages/api-spec` | The `HttpApi` definition both the server and the clients decode |
| `packages/sdk` | Typed client derived from the spec |
| `apps/api` | The Worker: handlers, Durable Objects, queues, workflows, migrations |
| `apps/dashboard` | Merchant console (Effect UI) |
| `apps/checkout` | Hosted checkout (Effect UI) |
| `scripts/seed` | The deterministic seed and its generator tests |
| `docs` | Spec, phases, ADRs, generated error reference, deploy checklist |

## Local development

Prerequisites: Node 22.18 or newer (this repo is developed on Node 26), pnpm 11
through `corepack enable`, and no Cloudflare account. Everything below runs
locally; `wrangler dev` needs no login and no network beyond localhost.

```sh
pnpm install
cp scripts/seed/dev.vars.example apps/api/.dev.vars
pnpm db:migrate
pnpm dev:api
```

`pnpm dev:api` serves the Worker on <http://127.0.0.1:8787>. `GET /health`
answers `{"ok":true}`. If that port is taken, run
`pnpm --filter @zepay/api exec wrangler dev --port 8790` and pass
`pnpm seed --base-url http://127.0.0.1:8790` so the two agree. `apps/api/.dev.vars` holds the two local-only secrets the
worker refuses to start without (`VAULT_KEY`, `VAULT_KEK`); the example file is
a fixture, not a credential, and never belongs on a deployed worker.

In a second terminal, load a dataset:

```sh
pnpm seed
```

`pnpm seed` provisions a local merchant and its dev keys, connects four
simulator accounts, then drives the real HTTP surface. It prints the keys and
the summary. Smaller or differently shaped runs:

```sh
pnpm seed --seed demo --payments 500
pnpm seed --help
```

Then the console:

```sh
VITE_ZEPAY_BASE_URL=http://127.0.0.1:8787 pnpm dev:dashboard
```

Open the console and either ask for an email sign-in link or paste the secret
key the seed printed. Nothing is built into the bundle: the key stays in that
tab's session storage, the email link leaves a session cookie, and `?mock=1`
opens labelled demo data without either.

The live hosted checkout needs a publishable key and a session link the merchant
mints with its secret key:

```sh
VITE_ZEPAY_PUBLISHABLE_KEY=pk_test_seed_local_dev_key_0001 pnpm dev:checkout

curl -sS -X POST http://127.0.0.1:8787/v1/checkout_sessions \
  -H "Authorization: Bearer sk_test_seed_local_dev_key_0001" \
  -H "Content-Type: application/json" -H "Idempotency-Key: link-1" \
  -d '{"paymentId":"pay_…"}'
```

Open the `checkoutUrl` the API answers with. The fixture pages still run with:

```sh
VITE_CHECKOUT_FIXTURE=1 pnpm dev:checkout
```

Reset local data at any time; the seed is built to be re-run.

```sh
rm -rf apps/api/.wrangler && pnpm db:migrate && pnpm seed
```

## Checks

```sh
pnpm check
```

Three passes, and each one is a gate:

- `pnpm lint` runs Oxlint with `@cloudflare/oxlint-config`, type-aware.
- `pnpm typecheck` runs `tsc -b --force` over every package, the apps and the seed.
- `pnpm test` runs each package's Vitest suite (the Worker suite runs inside
  workerd through `@cloudflare/vitest-plugin`), the seed generator's Node test
  file, and the Alchemy stack drift test.

`pnpm --filter @zepay/api build` bundles the Worker with `wrangler deploy
--dry-run` and writes `apps/api/dist`. It needs no account and deploys nothing.

## What the seed produces

The plan is a pure function of `--seed`: same seed, same amounts, currencies,
scenarios, follow-up steps and outage window. Every request carries a derived
`Idempotency-Key`, and the minted card tokens are cached beside the local
database, so a second run replays the first instead of duplicating it. The
payment count stays flat; only new seeds add data.

- 2,000 payments over NGN, GHS, KES, XOF, EUR and USD, with realistic ticket
  sizes per currency in minor units.
- Card, mobile money, bank transfer and wallet redirect methods. Card tokens
  come from the real vault (`POST /v1/tokens`, publishable key).
- Outcomes: approvals, declines, connector timeouts, connector outages,
  manual-capture holds (some captured in part, some in full, some voided),
  3DS challenges, and refunds (full and partial) against captured payments.
- The simulator's magic amounts drive outcomes: a minor amount ending `0002`
  declines with `insufficient_funds`, `0500` is `ConnectorUnavailable`, `0408`
  is `ConnectorTimeout`. The generator asserts each forced outcome at plan time,
  and the run checks every response against it.
- One outage window in the middle of the run re-routes all traffic to a
  degraded simulator account (`failureRate: 1`). The first payments cascade to
  healthy accounts and record both attempts; after five availability failures
  that account's circuit breaker opens and the router routes around it until the
  cooldown. The window ends by restoring the base split and disabling the
  account again.
- 3DS payments are created with the simulator's magic `3ds` card token, so they
  land in `requires_action`, then a signed inbound webhook
  (`POST /webhooks/simulator/:accountId`) advances them through the queue. The
  simulator ignores the token id, which is why this is the one identifier the
  seed invents instead of tokenizing.
- The last few payments run after a webhook endpoint is created, so the console's
  deliveries page has real rows. The endpoint points at `seed.invalid`, which
  never resolves: deliveries retry with backoff and end in the dead-letter
  queue, which is the behaviour worth seeing.
- All accounts are the `simulator` connector. The seed never contacts a PSP, so
  "connector" in the summary means the connector account, and the interesting
  split is which account served a payment.

The summary prints payments by state, by currency, by connector account and by
error code, the authorized volume per currency, the follow-up counts, and any
place where the wire disagreed with the plan. A dataset has no mismatches; a
second run started inside the breaker cooldown can show a few payments
"refused by open breakers", which is the router protecting itself rather than a
disagreement.

## Documentation

- [`docs/SPEC.md`](docs/SPEC.md): who it is for, the error model, routing, the API surface.
- [`docs/PHASES.md`](docs/PHASES.md): phase plan and the unit DAG this repo was built from.
- [`docs/adr`](docs/adr): stack, predictable errors, routing, execution, deploy gates.
- [`docs/errors.md`](docs/errors.md): the generated taxonomy (`pnpm errors:docs`).
- [`apps/api/NOTES.md`](apps/api/NOTES.md): per-unit decisions, deviations and open product calls.
- [`docs/DEPLOY.md`](docs/DEPLOY.md): the human-gated Alchemy deploy, smoke test, rollback and destroy.
