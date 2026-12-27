import { alertRoom } from "./alerts.ts"
import { reporterOf } from "./send.ts"
import type { LogRecord } from "./send.ts"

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
  if (news.alert === true) {
    alertRoom(env, `${news.body}${news.merchantId === undefined ? "" : ` (${news.merchantId})`}`)
  }
}
