import { waitUntil } from "cloudflare:workers"
import { Effect, Option, Schema } from "effect"
import { roomFor } from "./page-errors.ts"
import { reporterOf } from "./send.ts"
import type { LogRecord } from "./send.ts"

const AlertSettings = Schema.Struct({ ALERT_WEBHOOK_URL: Schema.NonEmptyString })

const patienceMs = 5000

// A chat webhook takes about sixty messages a minute, and nobody reads more.
const hasAlertRoom = roomFor(20)

export interface SecurityNews {
  /** Such as `key_created`. */
  readonly what: string
  readonly severity: LogRecord["severity"]
  readonly body: string
  readonly merchantId?: string | undefined
  /** Worth a message to the people who run this copy of Zepay, not only a line in the log. */
  readonly alert?: boolean
  readonly attributes?: LogRecord["attributes"]
}

const alert = async (address: string, { body, merchantId }: SecurityNews): Promise<void> => {
  const response = await fetch(address, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: `Zepay: ${body}${merchantId === undefined ? "" : ` (${merchantId})`}` }),
    signal: AbortSignal.timeout(patienceMs)
  })
  await response.body?.cancel()
  if (!response.ok) {
    await Effect.runPromise(Effect.logWarning(`the alert address answered ${response.status}`))
  }
}

/** Tells the log service, and a chat room when it matters. Neither can slow down or fail the request. */
export const tellSecurity = (env: Env, news: SecurityNews): void => {
  reporterOf(env)(async () => [
    {
      event: `security.${news.what}`,
      severity: news.severity,
      body: news.body,
      attributes: { "zepay.merchant_id": news.merchantId, ...news.attributes }
    }
  ])
  const settings = Schema.decodeUnknownOption(AlertSettings)(env)
  if (news.alert === true && Option.isSome(settings) && hasAlertRoom(Date.now())) {
    waitUntil(alert(settings.value.ALERT_WEBHOOK_URL, news).catch(() => undefined))
  }
}
