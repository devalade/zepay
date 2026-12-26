import { Effect } from "effect"
import type { SubscriptionRecord } from "@zepay/domain"
import { first, statement } from "../db/d1.ts"
import type { LogRecord } from "./send.ts"

export const sellerRecord = (
  what: string,
  body: string,
  merchantId: string,
  attributes: LogRecord["attributes"] = {}
): LogRecord => ({
  event: `seller.${what}`,
  severity: "info",
  body,
  attributes: { "zepay.merchant_id": merchantId, ...attributes }
})

/** Says a seller connected a provider, the first time only. The simulator every seller starts with is none. */
export const firstProviderRecords = (
  db: D1Database,
  account: { readonly id: string; readonly merchant_id: string; readonly connector: string; readonly mode: string }
): Effect.Effect<ReadonlyArray<LogRecord>> => {
  if (account.connector === "simulator") {
    return Effect.succeed([])
  }
  return Effect.map(
    first<{ readonly id: string }>("telemetry.first_provider", () =>
      statement(
        db,
        "SELECT id FROM connector_accounts WHERE merchant_id = ? AND connector <> 'simulator' AND id <> ? LIMIT 1",
        account.merchant_id,
        account.id
      ).all<{ readonly id: string }>()
    ),
    (other) =>
      other === undefined
        ? [
            sellerRecord("first_provider", `A seller connected their first provider, ${account.connector}`, account.merchant_id, {
              "zepay.provider": account.connector,
              "zepay.mode": account.mode
            })
          ]
        : []
  )
}

/** A subscription that started or was canceled. Renewals are payments, so they are told as such. */
export const subscriptionRecords = (
  { subscription }: SubscriptionRecord,
  names: ReadonlyArray<string>
): ReadonlyArray<LogRecord> =>
  names.flatMap((name): ReadonlyArray<LogRecord> => {
    if (name !== "subscription.created" && name !== "subscription.canceled") {
      return []
    }
    const started = name === "subscription.created"
    return [
      {
        event: started ? "subscription.started" : "subscription.canceled",
        severity: "info",
        body: started ? "A subscription started" : "A subscription was canceled",
        attributes: { "zepay.merchant_id": subscription.merchantId, "zepay.subscription_id": subscription.id }
      }
    ]
  })
