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
| Who joined? | `event.name:seller.signed_up` |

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
