# One plug for logs and errors

Owner's decision, 26 December 2026: "We don't need two services. My goal is to let them use Loglane or Owlee. They will plug and it will work."

Zepay sends its payment events and errors as OpenTelemetry logs over HTTP, to one address with one key, both set at deploy. We chose this over PostHog's and Sentry's own formats because it is the one format that Loglane, Owlee and PostHog all document, so nobody needs a second service. We do not build a collector: Loglane and Owlee are open source already. Without an address nothing is sent. Card numbers, phone numbers, emails, names and provider keys are never sent, and sending never slows down or fails a payment.

Security alerts are the one exception, because Owlee cannot send alerts from logs: an optional chat webhook (27 December 2026). New server errors go there too, with the search to paste into the log service. Zepay posts them itself, so nobody runs a second worker that reads the logs. Owner, 27 December 2026: "We don't need to do it for zepay because it's an opensource  tools. I just show them some example." So the webhook stays off on zepay.zecreator.com, and `docs/LOGS.md` shows how to connect Orbit, Slack or Discord.

How to connect one is in `docs/LOGS.md`.

Owner, 27 December 2026: add the screens people open, "just to see how they are using the app". They go through the same plug, without a cookie and without record IDs, so nobody needs a second service for it.
