import { waitUntil } from "cloudflare:workers"
import { Effect, Option, Schema } from "effect"

const Settings = Schema.Struct({
  OTEL_EXPORTER_OTLP_ENDPOINT: Schema.NonEmptyString,
  OTEL_EXPORTER_OTLP_HEADERS: Schema.optionalKey(Schema.String)
})

type Settings = typeof Settings.Type

export interface LogRecord {
  /** Such as `payment.paid`. */
  readonly event: string
  readonly severity: "info" | "warn" | "error"
  /** One sentence for whoever reads the list. */
  readonly body: string
  readonly traceId?: string | undefined
  readonly attributes: Readonly<Record<string, string | number | boolean | undefined>>
}

/** Sends in the background. It cannot fail and nobody waits for it. */
export type Report = (records: () => Promise<ReadonlyArray<LogRecord>>) => void

const severities = { info: 9, warn: 13, error: 17 } satisfies Record<LogRecord["severity"], number>

const valueOf = (value: string | number | boolean) => {
  if (typeof value === "string") {
    return { stringValue: value }
  }
  if (typeof value === "boolean") {
    return { boolValue: value }
  }
  return Number.isInteger(value) ? { intValue: String(value) } : { doubleValue: value }
}

const attributesOf = (attributes: LogRecord["attributes"]) =>
  Object.entries(attributes).flatMap(([key, value]) => (value === undefined ? [] : [{ key, value: valueOf(value) }]))

const traceHex = /^[0-9a-f]{32}$/u

/** A caller may send its own request ID, so only one that is plainly an ID counts. */
export const hexOf = (traceId: string | undefined): string | undefined => {
  const hex = traceId?.replaceAll("-", "").toLowerCase()
  return hex !== undefined && traceHex.test(hex) ? hex : undefined
}

/** The body of one OTLP/HTTP logs request, in its JSON form. */
export const payloadOf = (records: ReadonlyArray<LogRecord>, atMillis: number) => ({
  resourceLogs: [
    {
      resource: { attributes: attributesOf({ "service.name": "zepay" }) },
      scopeLogs: [
        {
          scope: { name: "zepay" },
          logRecords: records.map(({ event, severity, body, traceId, attributes }) => {
            const hex = hexOf(traceId)
            return {
              timeUnixNano: `${atMillis}000000`,
              observedTimeUnixNano: `${atMillis}000000`,
              severityNumber: severities[severity],
              severityText: severity.toUpperCase(),
              eventName: event,
              body: { stringValue: body },
              attributes: attributesOf({
                "event.name": event,
                ...attributes,
                "zepay.trace_id": hex === undefined ? undefined : traceId
              }),
              ...(hex === undefined ? undefined : { traceId: hex })
            }
          })
        }
      ]
    }
  ]
})

const decoded = (value: string): string =>
  Option.getOrElse(Option.liftThrowable(decodeURIComponent)(value), () => value)

/** `name=value` pairs with commas between them, as every OpenTelemetry tool reads them. */
export const headersOf = (written: string): Readonly<Record<string, string>> =>
  Object.fromEntries(
    written.split(",").flatMap((pair) => {
      const at = pair.indexOf("=")
      const name = pair.slice(0, at).trim()
      return at < 1 || name === "" ? [] : [[name, decoded(pair.slice(at + 1).trim())]]
    })
  )

const patienceMs = 5000

const deliver = async (settings: Settings, records: ReadonlyArray<LogRecord>): Promise<void> => {
  if (records.length === 0) {
    return
  }
  const response = await fetch(`${settings.OTEL_EXPORTER_OTLP_ENDPOINT.replace(/\/+$/u, "")}/v1/logs`, {
    method: "POST",
    headers: { ...headersOf(settings.OTEL_EXPORTER_OTLP_HEADERS ?? ""), "content-type": "application/json" },
    body: JSON.stringify(payloadOf(records, Date.now())),
    signal: AbortSignal.timeout(patienceMs)
  })
  await response.body?.cancel()
  if (!response.ok) {
    await Effect.runPromise(Effect.logWarning(`the log service answered ${response.status}`))
  }
}

const silent: Report = () => undefined

export const reportsTo = (env: Env): Settings | undefined =>
  Option.getOrUndefined(Schema.decodeUnknownOption(Settings)(env))

/** Where this copy of Zepay sends what happens. Without an address it sends nothing. */
export const reporterOf = (env: Env): Report => {
  const settings = reportsTo(env)
  return settings === undefined
    ? silent
    : (records) => {
        // A log service that is down must cost a payment nothing.
        waitUntil(
          records()
            .then((ready) => deliver(settings, ready))
            .catch(() => undefined)
        )
      }
}
