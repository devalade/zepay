# See your payments and errors in one place

Connect one log service to your copy of Zepay and it receives every payment
event and every error. Without one, Zepay sends nothing.

Any service that takes OpenTelemetry logs over HTTP works. You need its address
and its key.

## Loglane

Loglane is open source and runs on your own Cloudflare account, like Zepay. You
ask it questions from your coding agent.

1. Run `bunx loglane install` and follow it. See [Loglane's deploy guide](https://loglane.dev/docs/get-started/deploy).
2. Create an ingest token in Loglane. It starts with `lli_`.
3. Put these in the `.env` that Zepay deploys with:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.your-loglane-domain.com
OTEL_EXPORTER_OTLP_HEADERS=x-loglane-token=lli_your_token,x-loglane-dataset=zepay
```

4. Run `pnpm run deploy`.

## Owlee

Owlee is open source and runs from one Docker image. It has a log search page
you use in the browser.

1. [Install Owlee](https://github.com/coollabsio/owlee/blob/main/docs/install.md).
2. Open Sources and create one named `zepay`. Copy the two lines it shows into
   the same `.env`:

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=https://owlee.your-domain.com/otlp
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20your_token
```

3. Run `pnpm run deploy`.

## PostHog

If you already use PostHog, send to its logs with your project token. In Europe
the address starts with `https://eu.i.posthog.com`.

```sh
OTEL_EXPORTER_OTLP_ENDPOINT=https://us.i.posthog.com/i
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20your_project_token
```

## Check that it works

Make one test payment. Within a few seconds you should see `Payment created`
and `Payment paid through …`.

If nothing arrives, run `pnpm exec wrangler tail zepay-api`, make another
payment and look for `the log service answered` with a number. 401 means the key
is wrong, 404 means the address is wrong.

## Questions to ask

In Loglane, ask your coding agent. In Owlee, type the search on the Logs page.

| Question | Owlee search |
| --- | --- |
| What broke today? | `level:error` |
| What happened for this trace ID? | `trace:` and the ID, without dashes |
| Which payments failed, and why? | `event.name:payment.failed` |
| When did Zepay move a payment to another provider? | `event.name:payment.moved` |
| How is MTN in Benin doing? | `zepay.network:mtn zepay.country:BJ` |
| How is one provider doing? | `zepay.provider:fedapay` |
| Where do visitors come from? | `event.name:screen.opened zepay.place:landing`, then read `zepay.source` |
| Who came from one place? | `zepay.source:whatsapp` |
| Which screens do people open? | `event.name:screen.opened` |
| What did one seller look at? | `event.name:screen.opened zepay.merchant_id:` and their ID |
| Who tries the demo? | `event.name:screen.opened zepay.place:demo` |
| Who was refused or stopped? | `level:warn` |
| Who joined? | `event.name:seller.signed_up` |

## Get told in a chat room

Optional. Zepay can post a short message to a chat room you already use. Create
an incoming webhook for the room, put its address in the same `.env`, then run
`pnpm run deploy`. Use one of these:

```sh
# Orbit
ALERT_WEBHOOK_URL=https://orbit.your-domain.com/api/v1/hooks/chat/your_id/your_secret

# Slack
ALERT_WEBHOOK_URL=https://hooks.slack.com/services/your/webhook/address

# Discord: add /slack to the end of the address it gives you
ALERT_WEBHOOK_URL=https://discord.com/api/webhooks/your_id/your_token/slack
```

Any other tool works if it takes Slack's `{ "text": "…" }`. Keep the address
secret: whoever has it can post in your room.

You get messages like these:

```text
Zepay: A seller sent money to a wallet in live (mer_01ARZ3NDEKTSV4RRFFQ69G5FAV)
Zepay: A seller changed the keys of fedapay in live (mer_01ARZ3NDEKTSV4RRFFQ69G5FAV)
Zepay: Someone asked for too many sign-in links and was stopped
Zepay: TypeError in api: x is not a function
Search the logs for trace:0b0e7a526a534c399a520d9a7a5a4f10
```

The room hears when a live payout is sent, a live provider is connected or its
keys change, a live key is ended, someone is stopped by a limit, or a new error
appears on Zepay's servers. The same error is told at most once an hour by each
server. Errors in a visitor's browser stay in the log service only. A message
never holds a phone number, an email or a key.

Paste the `trace:` search into Owlee's Logs page, or ask Loglane for that trace
ID, to see the whole request. Without `ALERT_WEBHOOK_URL`, no message is sent.
It works with or without a log service.

## What is sent

| Event | When |
| --- | --- |
| `payment.created`, `payment.paid`, `payment.failed` | As a payment goes |
| `payment.moved` | A provider failed and another one took over |
| `seller.signed_up` | A new seller signs up |
| `seller.first_provider` | They connect their first real provider |
| `seller.first_test_payment`, `seller.first_live_payment` | Their first paid payment in each mode |
| `subscription.started`, `subscription.canceled` | A shopper subscribes or cancels |
| `screen.opened` | Someone opens a screen of the landing page, sign-in, demo, console or payment page |
| `security.signed_in` | A seller signs in |
| `security.sign_in_refused` | A sign-in link was used, expired or made up |
| `security.sign_in_limited`, `security.payments_limited` | One address asked for too many sign-in links, or started too many payments |
| `security.code_refused` | A signed-in browser typed a wrong or expired code |
| `security.key_refused` | An API key did not work. At most 10 a minute from each server |
| `security.key_created`, `security.key_revoked` | A seller makes or ends an API key |
| `security.provider_connected`, `security.provider_keys_changed` | A seller connects a provider or changes its keys |
| `security.payout_created` | A seller sends money to a wallet |
| `error` | Something broke in the API, a job, a queue, the console or the payment page |

Payment events carry the payment and seller IDs, test or live, amount, currency,
method, network, country, provider, error code, number of tries and the time
since the payment was created.

`screen.opened` carries the screen (`/payments/$id`, never the ID itself), the
visitor's country, a random number that holds one visit together, and the seller
ID when a seller who signed in by email is in the console. No cookie is set.

The first screen of a visit also says where it came from, in `zepay.source`: the
site that linked to you (`google.com`, never the page), or `direct` when the
browser does not say. Apps such as WhatsApp usually do not say, so tag the links
you share: `https://your-zepay.com/?utm_source=whatsapp&utm_campaign=launch`. The
tags arrive as `zepay.source`, `zepay.medium` and `zepay.campaign`.

## What is never sent

Card numbers and tokens, phone numbers, emails, names, descriptions, anything
the seller wrote on the payment, and provider keys. Error messages are cleaned
first: emails, long numbers, keys and everything in quotes become `[hidden]`.

Sending happens after the payment is handled. If the log service is slow or
down, payments carry on and those events are lost.
