# Zepay

Payment orchestration and simple selling on Cloudflare, built with Effect.
One API, one error language, smart routing across payment providers, and
payment pages with subscriptions that anyone can set up in minutes.

**Live:** <https://zepay.zecreator.com> · look around with [demo data](https://zepay.zecreator.com/demo), no account needed.

<p align="center">
  <a href="https://zepay.zecreator.com"><img src="docs/screenshots/landing.png" alt="Zepay's landing page: A provider goes down. Your sale doesn't. Below, an MTN payment moves from FeexPay, which is down, to PayPlus Africa" width="100%"></a>
</p>

## Screenshots

### What the shopper sees

<p align="center">
  <img src="docs/screenshots/checkout-desktop.png" alt="The payment page of a small seller: a sewing pattern club at XOF 5,000 every month, with card, mobile money and bank" width="100%">
</p>

| Mobile money on a phone | Paid | In the shopper's own currency |
| --- | --- | --- |
| <img src="docs/screenshots/mobile-money-phone.png" alt="Paying with MTN on a phone" width="240"> | <img src="docs/screenshots/paid-phone.png" alt="XOF 5,000 paid, with the date of the next payment and a button to manage the subscription" width="240"> | <img src="docs/screenshots/converted-desktop.png" alt="The same product shown as EUR 7.99, converted at today's rate" width="520"> |

### What the seller sees

| | |
| --- | --- |
| ![Home: what came in this month, day by day, and the payments that need you](docs/screenshots/home-desktop.png) | ![A payment opened beside the list, with every step it went through](docs/screenshots/payment-desktop.png) |
| ![Products on sale, one opened with its prices and its link to share](docs/screenshots/product-desktop.png) | ![Subscriptions: what comes in every month and who missed a payment](docs/screenshots/subscriptions-desktop.png) |
| ![Providers with their approval rates](docs/screenshots/providers-desktop.png) | ![Developers: from an install to a paid user in five steps](docs/screenshots/developers-desktop.png) |

## What you can do with it

**Sell without writing code.** Sign up with an email link, add a product with
real pictures, set prices per currency (or one price, converted at the live
rate for everyone else), and share the payment page link. Shoppers see the
price in their own currency, pay by card, mobile money or bank, and can
subscribe monthly or yearly.

**Run subscriptions.** Cards renew automatically. Mobile money and bank
subscribers get a renewal link by email. A missed renewal gets a 7-day grace
period with retries, and subscribers cancel from a link in every email.

**Sell from your own app.** Say what you sell in a `zepay.config` file, run
`npx zepay push`, then make one call to sell and one to know who paid. Your
editor completes your product names. See the [SDK guide](packages/sdk/README.md).

**Orchestrate payments.** One API in front of Stripe, Adyen, Checkout.com,
Paystack, Flutterwave, pawaPay, FedaPay, FeexPay, PayPlus Africa and KkiaPay (plus a built-in simulator). Every payment is routed automatically:
Zepay ranks the accounts that can take it by success-rate learning (and by
cost when you choose Balanced), fails over only when that is safe, and records
why it went where it went.

**Use network tokens where a provider accepts them.** A saved card can be
turned into a network token by a tokenization provider, and the card number
stays in the vault for every provider that does not accept one. The only
tokenization provider in this repository is the simulator; no real Visa or
Mastercard token service is connected yet.

**Get one error language.** Every outcome, from a decline to a provider
outage, has a published code, an HTTP status and a retryable flag
([`docs/errors.md`](docs/errors.md), `GET /v1/errors`). Nothing returns an
unclassified error.

## Who it is for, and what hurts

**For** solo sellers and small teams who sell online, with their own app or with
only a payment page to share. No payments engineer needed. Bigger businesses can
use it too, but they are not who it is designed for first.

**What hurts today.** Taking cards and mobile money in several countries means an
account, an integration and a dashboard for each provider. When one is down, the
sale is lost and nobody notices. Mobile money does not renew by itself, so
subscriptions are chased by hand. Knowing who has paid means storing every
webhook yourself.

**What this is.** An open payment orchestrator: one versioned HTTP API, a closed
error taxonomy that every outcome maps into, one signed webhook format, a
double-entry ledger, and an automatic router with a success-rate bandit and
per-account circuit breakers. It runs as a Cloudflare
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

                             ├─ SubscriptionDO one per subscription: periods, renewals, grace
                             ├─ MEDIA         R2: product pictures, served at /media/*
                             └─ EMAIL         Cloudflare Email Sending: sign-in and renewal links

apps/console     React console (email or key sign-in, or ?mock=1)
apps/checkout    React payment pages at /p/:product
```

Every attempt records the routing decision that produced it: candidate list,
scores and the reason. "Why did this payment go to that
account?" is answered from the payment itself, not from logs.

## Repository layout

| Path | What lives there |
| --- | --- |
| `packages/domain` | Money, ids, `PaymentIntent`, events, the closed error taxonomy |
| `packages/core` | Pure payment state machine, ledger posting, router, retry policy |
| `packages/connectors` | Connector interface, the simulator, ten provider adapters, fixtures |
| `packages/api-spec` | The `HttpApi` definition both the server and the clients decode |
| `packages/sdk` | The JavaScript and Effect clients, and the `zepay` command ([guide](packages/sdk/README.md)) |
| `apps/api` | The Worker: handlers, Durable Objects, queues, workflows, migrations |
| `apps/console` | Merchant console (React, ReUI) |
| `packages/kit` | The interface kit: tokens, components, logos and flags |
| `apps/checkout` | Payment page (React, ReUI) |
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
VITE_ZEPAY_BASE_URL=http://127.0.0.1:8787 pnpm dev:console
```

Open the console and either ask for an email sign-in link or paste the secret
key the seed printed. Nothing is built into the bundle: the key stays in that
tab's session storage, the email link leaves a session cookie, and `?mock=1`
opens labelled demo data without either.

The live hosted checkout needs no key at all. Start the dev server, then mint a
session link with the merchant's secret key:

```sh
pnpm dev:checkout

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

## Deploy

Infrastructure is the Alchemy v2 stack in [`alchemy.run.ts`](alchemy.run.ts):
`pnpm deploy:dev` (workers.dev) and `pnpm deploy` (prod on
`zepay.zecreator.com`). See [`docs/DEPLOY.md`](docs/DEPLOY.md).

## How it was built

The first version was written by OpenCode on DeepSeek v4.1 Flash, one brief per
unit (`scripts/run-unit.sh`), with a Claude Code session reviewing. Since the
redesign, a Claude Code session leads the work, reviews and deploys it.

## Documentation

- [`CONTEXT.md`](CONTEXT.md): the business language and rules (start here).
- [`AGENTS.md`](AGENTS.md): how to work in this repo and which skills to load.
- [`docs/SPEC.md`](docs/SPEC.md): who it is for, the error model, routing, the API surface.
- [`docs/PHASES.md`](docs/PHASES.md): phase plan and the unit DAG this repo was built from.
- [`docs/adr`](docs/adr): the few decisions that are hard to reverse.
- [`docs/errors.md`](docs/errors.md): the generated taxonomy (`pnpm errors:docs`).
- [`apps/api/NOTES.md`](apps/api/NOTES.md): per-unit decisions, deviations and open product calls.
- [`docs/LOGS.md`](docs/LOGS.md): send payment events and errors to Loglane, Owlee or PostHog.
- [`docs/DEPLOY.md`](docs/DEPLOY.md): the human-gated Alchemy deploy, smoke test, rollback and destroy.

## License

You can read, change and deploy Zepay.

| How you use it | What it costs |
| --- | --- |
| Not to make money | Free |
| To make money, up to $1,000 a month in payments | Free |
| To make money, once a month goes over $1,000 | [Sponsor @devalade](https://github.com/sponsors/devalade) from $10 a month |

The terms are in [`LICENSE`](LICENSE) (PolyForm Noncommercial 1.0.0) and
[`COMMERCIAL.md`](COMMERCIAL.md). The SDK in [`packages/sdk`](packages/sdk) is
[MIT](packages/sdk/LICENSE), so you can put it in any app.
