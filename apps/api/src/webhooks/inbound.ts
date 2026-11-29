import { Effect, Option, Schema } from "effect"
import type { HttpClient } from "effect/http"
import type { ConnectorShape, WebhookEvent, WebhookRequest } from "@zepay/connectors"
import type { ConnectorError } from "@zepay/domain"
import type { ConnectorName } from "@zepay/api-spec"

export type Ingest =
  | { readonly _tag: "events"; readonly events: ReadonlyArray<WebhookEvent> }
  | { readonly _tag: "rejected"; readonly reason: string }
  | { readonly _tag: "dropped"; readonly reason: string }
  | { readonly _tag: "retry"; readonly reason: string }

// The adapter normalizes exactly one notification item, so a batch has to be
// split before it sees one. Only the envelope is read here; each item stays an
// opaque JSON value the adapter parses.
const AdyenBatch = Schema.Struct({
  live: Schema.optionalKey(Schema.Union([Schema.String, Schema.Boolean])),
  notificationItems: Schema.Array(Schema.Unknown)
})

/**
 * Adyen sends a `notificationItems` array and its adapter normalizes exactly one
 * item, so a batch is split into single-item payloads first. Everything else is
 * already one payload.
 */
export const payloadsOf = (connector: ConnectorName, rawBody: string): ReadonlyArray<string> => {
  if (connector !== "adyen") {
    return [rawBody]
  }
  const decoded = Schema.decodeUnknownOption(Schema.fromJsonString(AdyenBatch))(rawBody)
  if (Option.isNone(decoded) || decoded.value.notificationItems.length <= 1) {
    return [rawBody]
  }
  return decoded.value.notificationItems.map((item: unknown) =>
    JSON.stringify(
      decoded.value.live === undefined
        ? { notificationItems: [item] }
        : { live: decoded.value.live, notificationItems: [item] }
    )
  )
}

/**
 * A signature failure is the caller's problem, a payload this adapter does not
 * model is ours to drop (a 5xx would make the PSP resend the whole batch), and a
 * transport failure is worth another attempt.
 */
const classify = (error: ConnectorError): Ingest => {
  switch (error._tag) {
    case "ConnectorAuthFailed":
      return { _tag: "rejected", reason: "the webhook signature did not verify" }
    case "ConnectorUnexpectedResponse":
      return { _tag: "dropped", reason: `an unmodelled payload (status ${error.status})` }
    case "ConnectorTimeout":
    case "ConnectorUnavailable":
    case "ConnectorRateLimited":
      return { _tag: "retry", reason: `the connector was unavailable (${error._tag})` }
    case "ConnectorInvalidRequest":
    case "ConnectorDeclined":
      return { _tag: "dropped", reason: `the payload was rejected (${error._tag})` }
    default: {
      const unreachable: never = error
      return unreachable
    }
  }
}

export const ingest = (
  connector: ConnectorShape,
  connectorName: ConnectorName,
  request: WebhookRequest
): Effect.Effect<Ingest, never, HttpClient.HttpClient> =>
  Effect.gen(function* () {
    const verified = yield* Effect.result(connector.verifyWebhook(request))
    if (verified._tag === "Failure") {
      return classify(verified.failure)
    }
    const events: Array<WebhookEvent> = []
    for (const rawBody of payloadsOf(connectorName, request.rawBody)) {
      const parsed = yield* Effect.result(connector.parseWebhook({ rawBody, headers: request.headers }))
      if (parsed._tag === "Failure") {
        const outcome = classify(parsed.failure)
        if (outcome._tag === "dropped") {
          yield* Effect.logWarning(`psp webhook dropped: ${outcome.reason}`)
          continue
        }
        return outcome
      }
      events.push(parsed.success)
    }
    return events.length === 0
      ? { _tag: "dropped", reason: "the payload carried no event" }
      : { _tag: "events", events }
  })
