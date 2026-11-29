# Deploying Zepay

Nothing in this repository deploys itself. There is no CI workflow, no deploy
script and no automation that runs `wrangler deploy`. Every step below is a
human gate: run it yourself, read the output, decide before moving on.

The order is: create resources, write the two ids into `apps/api/wrangler.jsonc`,
set secrets, migrate, deploy the API, then a smoke test against the deployed
worker.

## 0. Prerequisites

- A Cloudflare account with Workers, D1, KV, R2, Queues and Workflows available.
- `pnpm install` run once in the repository root.
- `wrangler` is a dev dependency of `apps/api`; every command below runs from
  `apps/api` and resolves the local binary.
- A human runs `pnpm --filter @zepay/api exec wrangler login` and completes the
  browser flow. This is the first gate: no agent should run it, and nothing in
  the repo calls it.

```sh
cd apps/api
pnpm exec wrangler whoami
```

## 1. Create the Cloudflare resources (human gate)

Each command prints an id. Copy it into `apps/api/wrangler.jsonc` in the place
named below before deploying; the checked-in file carries placeholder ids on
purpose so a deploy without this step fails loudly instead of writing into
someone else's account.

```sh
# D1 database for merchant state, payments, ledger and read models.
pnpm exec wrangler d1 create zepay
# -> d1_databases[0].database_id

# KV namespace used as a read-through cache.
pnpm exec wrangler kv namespace create CACHE
# -> kv_namespaces[0].id

# R2 bucket for the daily NDJSON event archive.
pnpm exec wrangler r2 bucket create zepay-events

# Queues. The two DLQs must exist before their consumers are deployed.
pnpm exec wrangler queues create zepay-psp-events
pnpm exec wrangler queues create zepay-psp-events-dlq
pnpm exec wrangler queues create zepay-webhooks-out
pnpm exec wrangler queues create zepay-webhooks-dlq
```

Analytics Engine has no create command. The `METRICS` binding writes to the
`zepay_metrics` dataset on the first payment and the dataset appears in the
dashboard then. Nothing to do here beyond keeping the name.

Durable Object namespaces, the Workflow (`zepay-workflows`) and the class
migration are declared in `wrangler.jsonc` and are created by the deploy itself.

## 2. Fix the cron block before deploying (human gate)

`apps/api/wrangler.jsonc` currently contains the `"triggers"` key twice: once
with the daily archive cron and once with the five-minute workflow cron. JSON
readers keep the last occurrence, so as checked in only `*/5 * * * *` reaches
Cloudflare and the R2 archive never runs. Merge them into one key before the
first deploy:

```jsonc
"triggers": {
  "crons": ["10 0 * * *", "*/5 * * * *"]
}
```

This file is intentionally left untouched by the unit that wrote this document.
Decide the schedule, then edit it.

## 3. Set the secrets (human gate)

There is no startup check. `GET /health` answers 200 without either secret,
because it never reads the vault. The failures land on the first request that
needs one: storing a connector account without `VAULT_KEY`, and the card vault
(so `POST /v1/tokens`) without a valid `VAULT_KEK`, both answer 500
`internal_error`.

```sh
# Passphrase for connector credentials (any high-entropy string).
pnpm exec wrangler secret put VAULT_KEY

# Base64 of exactly 32 bytes for the card vault KEK.
openssl rand -base64 32 | pnpm exec wrangler secret put VAULT_KEK
```

There is no API-key pepper in this codebase. API keys are stored as the SHA-256
of the plaintext, and no extra secret is folded into that hash. If a pepper is
wanted, it is a schema change plus a migration, not a secret to set today; see
"Decisions before real traffic" below.

`wrangler secret put` prompts for the value on stdin and stores it encrypted.
Never commit a value, and never reuse the local `.dev.vars` fixtures.

## 4. Apply the migrations (human gate)

```sh
pnpm exec wrangler d1 migrations apply zepay --remote
```

This creates the merchant, key, connector account, routing, payment, refund,
ledger, event, idempotency, webhook endpoint and webhook delivery tables. It
does not create demo data, a merchant or an API key.

## 5. Deploy the API worker (human gate)

```sh
pnpm exec wrangler deploy
```

The worker name is `zepay-api`. The command prints the deployed URL, for example
`https://zepay-api.<account>.workers.dev`. Record it: the dashboard, checkout and
PSP webhook URLs point at it. No `routes` entry is checked in, so that
workers.dev URL is what a deploy as checked in answers on. The
`zepay.zecreator.com` host in ADR 0005 is a proposal awaiting the human, and
nothing here assumes it.

A dry run that bundles without uploading is available, and is what
`pnpm --filter @zepay/api build` runs:

```sh
pnpm exec wrangler deploy --dry-run --outdir dist
```

### Static assets (not wired yet)

`apps/dashboard` and `apps/checkout` build with `pnpm --filter @zepay/dashboard
build` and `pnpm --filter @zepay/checkout build`, but neither app has a Wrangler
configuration, so there is no command in this repo that publishes them. Hosting
them is a decision to make before launch: a Workers Static Assets config per app
with `not_found_handling: "single-page-application"`, or Cloudflare Pages with
the same two build commands. Both need `VITE_ZEPAY_BASE_URL` set to the deployed
API URL at build time.

## 6. Smoke test (human gate)

For a human who chose to run step 5. Nothing in this program deploys and no line
below is an instruction to deploy. Run these against the deployed URL. Replace
`API` with it.

```sh
API=https://zepay-api.<account>.workers.dev

curl -sS "$API/health"
# {"ok":true,"version":"0.0.0"}

curl -sS "$API/v1/errors"
# 200 with no Authorization header: the published taxonomy, {"errors":[...]}

curl -sS "$API/v1/payments" -H "Authorization: Bearer sk_live_bogus" -i | head -1
# HTTP/2 401, with a trace_id in the body
```

The remaining smoke test needs one merchant and one secret key. There is no
admin API for either, so this is SQL against remote D1. Generate a valid ULID
merchant id, a key id and a key:

```sh
eval "$(node -e '
const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const ulid = () => "0" + Array.from({ length: 25 }, () => alphabet[Math.floor(Math.random() * 32)]).join("")
console.log(`MERCHANT=mer_${ulid()}`)
console.log(`KEY_ID=key_${ulid()}`)
console.log(`KEY=sk_live_${require("crypto").randomBytes(24).toString("hex")}`)
')"
```

Then insert the merchant and the key, and confirm the key authenticates:

```sh
HASH=$(printf %s "$KEY" | shasum -a 256 | cut -d" " -f1)
NOW=$(date -u +%Y-%m-%dT%H:%M:%S.000Z)

pnpm exec wrangler d1 execute zepay --remote --command "
INSERT INTO merchants (id, name, email, country, status, created_at, updated_at)
VALUES ('$MERCHANT', 'Production merchant', NULL, 'NG', 'active', '$NOW', '$NOW');
INSERT INTO api_keys (id, merchant_id, kind, key_hash, prefix, status, created_at)
VALUES ('$KEY_ID', '$MERCHANT', 'secret', '$HASH', '${KEY:0:12}', 'active', '$NOW');
"

curl -sS "$API/v1/payments?limit=1" -H "Authorization: Bearer $KEY"
# {"data":[],"hasMore":false}
```

A first payment needs a connector account. The simulator is the one connector
that needs no real credentials, and it is the right way to prove the deploy end
to end:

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

The second call proves the error taxonomy survives the deploy: a 402 with the
fixed body, a decline code and a trace id. If it returns 500 or an unclassified
error, stop and read the Worker logs.

Archive one day of events by hand to prove the cron path, then read the object
back (the archive writes the UTC day before the scheduled time):

```sh
curl -sS "$API/cdn-cgi/handler/scheduled?cron=10+0+*+*+*"
DAY=$(node -e 'console.log(new Date(Date.now() - 86_400_000).toISOString().slice(0, 10))')
pnpm exec wrangler r2 object get "zepay-events/events/$DAY.ndjson" --file archive.ndjson
head -c 300 archive.ndjson
```

`wrangler r2 object` has no list command, so browse the bucket in the Cloudflare
dashboard when you need to see the archive history.

## 7. Decisions before real traffic (human gate)

These are open product calls, not deploy steps. Each one is also recorded in
`apps/api/NOTES.md`. The deploy target and the defaults this repository shipped
around are in `docs/adr/0005-deploy-and-gate-decisions.md`.

1. **The simulator connector is part of the registry.** On a live worker any
   merchant can create a `simulator` account and mark payments succeeded without
   money moving. Remove it from `src/connectors/registry.ts` for production, or
   gate it behind an environment flag.
2. **There is no admin surface for merchants, keys or connector onboarding.** A
   new merchant is a SQL insert, and a new key means computing its SHA-256 by
   hand. Decide whether the first customers are onboarded by SQL or whether an
   admin route lands first.
3. **API keys have no pepper.** Stored hashes are plain SHA-256 of the key. If
   you want a server-side pepper before the first real key is issued, add it now;
   changing the hash later invalidates every key.
4. **The dashboard and checkout have no hosting story.** See step 5.
5. **The live checkout cannot complete a payment.** The API has no route that
   attaches a method to an existing payment, and confirm requires the token the
   payment already carries. The fixture checkout works; the live one needs the
   attach route.
6. **Payment country comes from the merchant row** (`merchants.country`, default
   `NG`), because the create request has no country field. A merchant trading in
   several countries needs a per-payment country before routing can be right.
7. **Cron triggers are checked in twice.** Step 2 fixes it; nothing in CI will.
8. **The card vault is sandbox-only.** The CVC is sealed with the rest of the
   card and there is no rotation or erasure path yet. Do not put real cards
   through it until the retention decisions are made.
9. **Outbound webhook delivery has no request timeout.** A hung merchant
   endpoint holds a queue consumer for the platform maximum. Put a deadline on
   the `fetch` before relying on deliveries.
