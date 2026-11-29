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

Two secrets are bound to the Worker as `secret_text` on every deploy:

| Name | What it is |
| --- | --- |
| `VAULT_KEY` | Passphrase for connector credentials sealed before they reach D1. |
| `VAULT_KEK` | Base64 of exactly 32 bytes, the card vault KEK. |

`VAULT_KEK` is checked on every request, so `/health` refuses to boot without
it. Put both in a local `.env` (git-ignored) or export them:

```sh
cp .env.example .env
# edit .env with a real passphrase and:
openssl rand -base64 32
```

Alchemy reads the process environment. A missing value fails the deploy before
anything is uploaded. There is no webhook signing key or PSP key in the
environment: outbound webhook secrets are per endpoint in D1, and PSP
credentials are stored per connector account, sealed with `VAULT_KEY`.

## 3. Build the dashboard and checkout

The deploy script does this for you (`predeploy`), but the assembly is worth
knowing:

```sh
pnpm build:site
```

This builds `apps/dashboard` with Vite base `/`, builds `apps/checkout` with
Vite base `/checkout/`, then assembles both into `dist/site`:

- dashboard at `/`
- checkout at `/checkout/`

Alchemy hashes `dist/site` and uploads it as the Worker's static assets. The
Worker runs first for API paths (`/v1/*`, `/webhooks/*`, `/openapi.json`,
`/health`, `/docs/*`); everything else is served from the asset layer, with a
`single-page-application` fallback for dashboard deep links.

Set the build-time values from `.env.example` if the dashboard or checkout
must talk to a live API: `VITE_ZEPAY_BASE_URL` (absolute, normally
`https://zepay.zecreator.com`), and the merchant/publishable key variables for
the checkout. Without them both apps start in their fixture/mock mode.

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

curl -sS "$API/" | head -5
# the dashboard HTML

curl -sS "$API/checkout/" | head -5
# the checkout HTML
```

A first end-to-end payment needs a merchant and an API key. There is no admin
API for either, so this is still SQL against D1. Use `alchemy state` to find
the deployed database, or run the statement through a one-off Worker/script;
the shape is the same as the old checklist:

```sh
HASH=$(printf %s "$KEY" | shasum -a 256 | cut -d" " -f1)
```

Then create the simulator connector account, a successful payment, and the
decline that proves the error taxonomy survived the deploy:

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

1. The simulator connector is part of the registry. On a live worker a merchant
   can create one and mark payments succeeded without money moving.
2. There is no admin surface for merchants, API keys or connector onboarding.
3. API key hashes have no pepper.
4. The live checkout cannot attach a method to an existing payment; the
   merchant must create the payment with its method.
5. Payment country comes from the merchant row.
6. The card vault is sandbox-only until the CVC retention decision is made.
7. Outbound webhook delivery has no request timeout.
