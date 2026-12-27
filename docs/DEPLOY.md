# Deploying Zepay

Zepay deploys from one Alchemy v2 stack: `alchemy.run.ts`. The stack creates
the Worker, its static assets, D1, KV, R2, Queues, Durable Objects, the
Workflow, the Analytics Engine binding, both cron triggers and, on `prod`, the
`zepay.zecreator.com` custom domain. `apps/api/wrangler.jsonc` is no longer a
deploy config; it stays as the `@cloudflare/vitest-pool-workers` test config,
and `infra/stack.test.ts` fails the build if the stack and that file drift
apart.

Nothing in this repository deploys itself. Every command below is run by a
human, and a `prod` deploy is authorized by the standing ship-loop rule only
after `pnpm check` is green.

## 0. Prerequisites

- Node 22.18+ (Alchemy itself documents Node 24.11.1+; use 24 for deploys).
- `pnpm install` run once in the repository root.
- A Cloudflare account with Workers, D1, KV, R2, Queues, Workflows and
  Analytics Engine.
- The `zecreator.com` zone in that account. It is a Cloudflare zone (unlike
  `zcreator.com`, which uses Afternic nameservers). If the zone is not in the
  authenticated account, stop and ask; do not create a second zone.

## 1. Sign in once

Alchemy keeps Cloudflare credentials in a local profile, not in this repo.
This is the only interactive step:

```sh
pnpm exec alchemy profile edit --add Cloudflare
```

Complete the browser OAuth flow, or paste an API token with Workers, D1, KV,
R2, Queues, Workflows, Analytics Engine and Zone/DNS permissions. Check the
profile with:

```sh
pnpm exec alchemy profile list
```

For CI, skip the profile and export `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` instead. See `.env.example` for the names.

## 2. Set the secrets

Three secrets are bound to the Worker as `secret_text` on every deploy:

| Name | What it is |
| --- | --- |
| `VAULT_KEY` | Passphrase for connector credentials sealed before they reach D1. |
| `VAULT_KEK` | Base64 of exactly 32 bytes, the card vault KEK. |
| `OPERATOR_TOKEN` | The platform operator's credential for `/admin/v1`. An unset or empty value refuses every admin call. |

`VAULT_KEK` is checked on every request, so `/health` refuses to boot without
it. Put all three in a local `.env` (git-ignored) or export them:

```sh
cp .env.example .env
# edit .env with a real passphrase and:
openssl rand -base64 32
```

Keep different keys for prod in `.env.prod` (git-ignored too). `pnpm run deploy` uses that file when it exists, and `.env` when it does not. Always deploy a stage with the same `VAULT_KEY` and `VAULT_KEK`: with other ones, Zepay cannot open the provider keys and cards it already saved.

Alchemy reads the process environment. A missing value fails the deploy before
anything is uploaded. There is no webhook signing key or PSP key in the
environment: outbound webhook secrets are per endpoint in D1, and PSP
credentials are stored per connector account, sealed with `VAULT_KEY`.

Optional: `OTEL_EXPORTER_OTLP_ENDPOINT` and `OTEL_EXPORTER_OTLP_HEADERS` send
payment events and errors to Loglane, Owlee or PostHog. See [LOGS.md](LOGS.md).
`ALERT_WEBHOOK_URL` sends security alerts to a chat room.

## 2b. Onboard the email sending domain

Seller sign-in links are sent through Cloudflare Email Service from
`no-reply@zepay.zecreator.com`, using the `EMAIL` binding the stack declares. The
`zecreator.com` zone must be onboarded for **Email Sending** first, or every send
fails with `E_SENDER_NOT_VERIFIED`.

Dashboard:

1. Open **Compute & AI > Email Service > Email Sending**.
2. **Onboard Domain**, choose `zecreator.com`, then **Add records and onboard**.
3. The dashboard adds the SPF TXT record and the DKIM records for the zone. Wait
   for the domain status to read **Ready** (DNS usually settles in 5 to 15
   minutes).

CLI, same result:

```sh
# Turn sending on for the domain.
npx wrangler email sending enable zecreator.com

# Print the exact records this account must publish. The DKIM selector is
# per account, so copy the values this command prints, not values from a blog.
npx wrangler email sending dns get zecreator.com
```

Publish every record `dns get` lists (SPF `TXT` on the zone apex, DKIM `CNAME`
or `TXT` under `_domainkey`, and any return-path record it names), then check
the domain reads Ready in the dashboard.

Local and test runs never send mail: with `MAIL_CAPTURE=1` the worker keeps each
message in the `mail_outbox` table and logs it, so the API suite reads the
sign-in link from there. `pnpm dev:api` writes to
`apps/api/.wrangler/state`; read the newest row with:

```sh
pnpm exec wrangler d1 execute zepay --local \
  --command "SELECT recipient, body FROM mail_outbox ORDER BY id DESC LIMIT 1"
```

## 3. Build the console and checkout

The deploy script does this for you (`predeploy`), but the assembly is worth
knowing:

```sh
pnpm build:site
```

This builds `apps/console` with Vite base `/`, builds `apps/checkout` with
Vite base `/checkout/`, then assembles both into `dist/site`:

- console at `/`
- checkout at `/checkout/`

Alchemy hashes `dist/site` and uploads it as the Worker's static assets. The
Worker runs first for API paths (`/v1/*`, `/admin/v1/*`, `/auth/*`, `/webhooks/*`,
`/openapi.json`, `/health`); everything else is served from the asset layer, with a
`single-page-application` fallback for console deep links.

The console and the hosted checkout are served from the API host, so both
default their API base URL to the page's own origin. `VITE_ZEPAY_BASE_URL` is
only for a dev server on another port (for example `http://127.0.0.1:8787`).

No secret key is built into either bundle:

- A seller signs in with an email link. The console keeps only an HttpOnly
  session cookie; the server deletes the session row on sign-out. Pasting a
  secret key still works and keeps that key in the tab's session storage. Add
  `?mock=1` to the console URL for labelled demo data with no key at all.
- The hosted checkout holds a checkout session id and nothing else. The id
  names one payment, expires after an hour, and is the page's only credential.

`pnpm build:site` guards both directions: it refuses to run when a `VITE_*`
value looks like a secret key (`sk_test_…`, `sk_live_…`, and the other common
credential shapes), and it scans `dist/site` again after assembling it. To make
a checkout link, a merchant calls the API with its secret key:

```sh
curl -sS -X POST "$API/v1/checkout_sessions" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: link-1" \
  -d '{"paymentId":"pay_…"}'
```

The response carries `session.checkoutUrl`, which is the link to send the
shopper to; it is valid for one hour.

## 4. Deploy

```sh
# prod, https://zepay.zecreator.com
pnpm deploy

# personal dev stage, workers.dev only, every physical name suffixed -dev
pnpm deploy:dev
```

`pnpm deploy` runs `alchemy deploy --stage prod` after the site build. Alchemy
prints a plan and asks for approval; read it before answering. The same
command with `--yes` skips the prompt, which is for CI only.

`pnpm plan` shows the prod plan without applying anything. `alchemy deploy`
applies D1 migrations from `apps/api/migrations` before uploading the Worker,
and creates or updates the Durable Object SQLite classes on the same upload.

Stage isolation: `prod` keeps the account-wide names (`zepay`, `zepay-events`,
`zepay-psp-events`, `zepay-workflows`, and so on). Every other stage gets a
`-dev` suffix, so a dev deploy cannot write into production data.

## 5. Smoke test

Run these against the deployed host:

```sh
API=https://zepay.zecreator.com

curl -sS "$API/health"
# {"ok":true,"version":"0.0.0"}

curl -sS "$API/v1/errors"
# 200 with no Authorization header: the published taxonomy, {"errors":[...]}

curl -sS "$API/v1/payments" -H "Authorization: Bearer sk_live_bogus" -i | head -1
# HTTP/2 401 with a trace_id in the body

curl -sS "$API/admin/v1/merchants" -i | head -1
# HTTP/2 401: the operator surface refuses every call without OPERATOR_TOKEN

curl -sS "$API/" | head -5
# the console HTML

curl -sS "$API/checkout/" | head -5
# the checkout HTML

curl -sS -X POST "$API/v1/auth/email-link" \
  -H "Content-Type: application/json" -H "Idempotency-Key: smoke-signin-1" \
  -d '{"email":"you@example.com"}'
# {"sent":true}; the link arrives from no-reply@zepay.zecreator.com and works once
```

A seller who opens the link lands back on the console with a 30-day session; no
operator step is needed for test keys. Live keys are turned on by the operator:

```sh
pnpm admin enable-live --merchant mer_…
# prints sk_live_… and pk_live_… once
```

A first end-to-end payment needs a merchant and a secret key. Create both with
the operator CLI; it reads `ZEPAY_BASE_URL` and `OPERATOR_TOKEN` from the
environment or a `.env`, and never touches D1:

```sh
export ZEPAY_BASE_URL=https://zepay.zecreator.com
export OPERATOR_TOKEN=... # the same secret the Worker was bound with

pnpm admin create-merchant --name "Smoke Merchant" --country NG
# prints mer_…

pnpm admin create-key --merchant mer_… --kind secret --mode test
# prints sk_test_… once; the server stores only its hash
```

Use the printed key as `KEY`. A `--mode live` key is refused for the simulator,
and a live-key payment never routes to it. Then create the simulator connector
account, a successful payment, and the decline that proves the error taxonomy
survived the deploy:

```sh
curl -sS -X POST "$API/v1/connector_accounts" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: smoke-account-1" \
  -d '{"connector":"simulator","label":"smoke","credentials":{},"enabled":true}'

curl -sS -X POST "$API/v1/payments" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: smoke-payment-1" \
  -d '{"amount":{"currency":"NGN","amount":"100000"},"paymentMethod":{"_tag":"bank_transfer"},"confirm":true}'
# state "succeeded" with one attempt on the simulator account

curl -sS -X POST "$API/v1/payments" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: smoke-payment-2" \
  -d '{"amount":{"currency":"NGN","amount":"100002"},"paymentMethod":{"_tag":"bank_transfer"},"confirm":true}'
# HTTP 402, code "payment_declined", decline_code "insufficient_funds"
```

If the second call returns 500, stop and read the Worker logs with
`pnpm exec alchemy logs --stage prod`.

## 6. Rollback

Alchemy deploys the code and infrastructure declared by the current checkout.
To roll back, check out the last good commit and deploy again:

```sh
git checkout <last-good-sha>
pnpm deploy
```

That reinstates the previous Worker code and any resource settings the stack
declares. It does not undo D1 data or D1 migrations: migrations are
forward-only, so a schema change needs a new forward migration, not a checkout.

A failed deploy is safe to retry; Alchemy converges on the declared state.
`pnpm exec alchemy state --stage prod` shows what Alchemy believes is deployed.

## 7. Destroy

```sh
pnpm destroy:dev
```

This deletes the entire `dev` stage. For production use
`pnpm exec alchemy destroy --stage prod` deliberately and read the plan: it
removes the Worker, the custom domain, D1, KV, R2, queues and the Workflow.
There is no undo.

## 8. Decisions still open

These are product calls, not deploy steps:

1. The simulator connector is part of the registry. A test key can still create
   one and mark payments succeeded without money moving, so a deployed worker
   only proves the wiring, never a real provider.
2. The operator surface creates merchants and keys only. Connector onboarding is
   still a merchant-key API call, and there is no operator view of a merchant's
   payments.
3. API key hashes have no pepper.
4. A checkout session lives for one hour and names one payment. There is no way
   to revoke one early and no route to list a merchant's sessions.
5. A payment is routed by the shopper's country. The seller's is used when the
   shopper's is unknown, and to decide which providers can take a card.
6. The card vault is sandbox-only until the CVC retention decision is made.
7. Outbound webhook delivery has no request timeout.
8. A seller's test keys are minted at sign-up, but the console does not display
   them yet: it lists prefixes only. Until key management lands, an operator
   reads a merchant's keys with `pnpm admin list-keys`, which cannot show the
   plaintext either, so a seller who needs to call the API from a server needs a
   new key minted.
