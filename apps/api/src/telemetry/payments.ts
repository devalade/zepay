import { Effect, Option } from "effect"
import type { Payment } from "@zepay/core"
import { toPublicCode } from "@zepay/domain"
import type { DomainError, PaymentAttempt, PaymentEvent, PaymentIntent } from "@zepay/domain"
import { first, statement } from "../db/d1.ts"
import type { LogRecord } from "./send.ts"

export interface PaymentFacts {
  readonly mode: "test" | "live"
  /** The country routing used. Unknown until the payment is sent somewhere. */
  readonly country: string | undefined
  readonly durationMs: number
}

type ProviderOf = (accountId: string | undefined) => string | undefined

const methodOf = ({ paymentMethod }: PaymentIntent) => ({
  "zepay.method": paymentMethod?._tag,
  "zepay.network": paymentMethod?._tag === "mobile_money" ? paymentMethod.provider : undefined
})

const failureOf = (error: DomainError | undefined) => ({
  "zepay.error_code": error === undefined ? undefined : toPublicCode(error),
  "zepay.decline_code": error?._tag === "ConnectorDeclined" ? error.declineCode : undefined
})

const nameOf = (provider: string | undefined): string => provider ?? "a provider"

/**
 * What happened to a payment, in facts that name no person: never the phone
 * number, the email, the card, the description or anything the seller wrote
 * down about the shopper.
 */
export const paymentRecords = (
  before: Option.Option<Payment>,
  after: Payment,
  events: ReadonlyArray<PaymentEvent>,
  facts: PaymentFacts & { readonly providerOf: ProviderOf }
): ReadonlyArray<LogRecord> => {
  const { intent } = after
  const last = intent.attempts.at(-1)
  const common = {
    "zepay.payment_id": intent.id,
    "zepay.merchant_id": intent.merchantId,
    "zepay.mode": facts.mode,
    "zepay.currency": intent.amount.currency,
    "zepay.amount_minor": Number(intent.amount.amount),
    "zepay.country": facts.country,
    "zepay.provider": facts.providerOf(last?.connectorAccountId),
    "zepay.attempts": intent.attempts.length,
    "zepay.duration_ms": facts.durationMs,
    ...methodOf(intent)
  }
  const known = new Set(
    Option.match(before, { onNone: () => [], onSome: (payment) => payment.intent.attempts.map(({ id }) => id) })
  )
  const movedTo = (attempt: PaymentAttempt): ReadonlyArray<LogRecord> => {
    const place = intent.attempts.findIndex(({ id }) => id === attempt.id)
    const previous = place < 1 ? undefined : intent.attempts[place - 1]
    if (previous === undefined || known.has(attempt.id)) {
      return []
    }
    const from = facts.providerOf(previous.connectorAccountId)
    const to = facts.providerOf(attempt.connectorAccountId)
    return [
      {
        event: "payment.moved",
        severity: "warn",
        body: `Payment moved from ${nameOf(from)} to ${nameOf(to)}`,
        attributes: { ...common, "zepay.from_provider": from, ...failureOf(previous.error) }
      }
    ]
  }
  const recordsOf = (event: PaymentEvent): ReadonlyArray<LogRecord> => {
    switch (event._tag) {
      case "payment_created":
        return [{ event: "payment.created", severity: "info", body: "Payment created", attributes: common }]
      case "attempt_recorded":
        return movedTo(event.attempt)
      case "payment_captured":
      case "payment_recovered":
        return [
          {
            event: "payment.paid",
            severity: "info",
            body: `Payment paid through ${nameOf(common["zepay.provider"])}`,
            attributes: common
          }
        ]
      case "payment_failed": {
        const failure = failureOf(event.error)
        return [
          {
            event: "payment.failed",
            severity: "warn",
            body: `Payment failed: ${failure["zepay.decline_code"] ?? failure["zepay.error_code"] ?? "unknown"}`,
            attributes: { ...common, ...failure }
          }
        ]
      }
      case "payment_method_attached":
      case "payment_confirmed":
      case "fraud_checked":
      case "action_required":
      case "action_completed":
      case "payment_authorized":
      case "recovery_scheduled":
      case "recovery_resumed":
      case "payment_canceled":
      case "refund_recorded":
        return []
    }
  }
  return events.flatMap(recordsOf)
}

const providersOf = (db: D1Database, intent: PaymentIntent): Effect.Effect<ProviderOf> =>
  Effect.gen(function* () {
    const names = new Map<string, string>()
    for (const id of new Set(intent.attempts.map((attempt) => attempt.connectorAccountId))) {
      const row = yield* first<{ readonly connector: string }>("telemetry.provider", () =>
        statement(db, "SELECT connector FROM connector_accounts WHERE id = ?", id).all<{ readonly connector: string }>()
      )
      if (row !== undefined) {
        names.set(id, row.connector)
      }
    }
    return (accountId) => (accountId === undefined ? undefined : names.get(accountId))
  })

const isFirstPaid = (db: D1Database, intent: PaymentIntent, mode: "test" | "live"): Effect.Effect<boolean> =>
  Effect.map(
    first<{ readonly id: string }>("telemetry.first_paid", () =>
      statement(
        db,
        "SELECT id FROM payments WHERE merchant_id = ? AND key_mode = ? AND state = 'succeeded' AND id <> ? LIMIT 1",
        intent.merchantId,
        mode,
        intent.id
      ).all<{ readonly id: string }>()
    ),
    (other) => other === undefined
  )

export const readPaymentRecords = (
  db: D1Database,
  before: Option.Option<Payment>,
  after: Payment,
  events: ReadonlyArray<PaymentEvent>,
  facts: PaymentFacts
): Effect.Effect<ReadonlyArray<LogRecord>> =>
  Effect.gen(function* () {
    const { mode } = facts
    const providerOf = yield* providersOf(db, after.intent)
    const records = paymentRecords(before, after, events, { ...facts, providerOf })
    if (!records.some(({ event }) => event === "payment.paid") || !(yield* isFirstPaid(db, after.intent, mode))) {
      return records
    }
    return [
      ...records,
      {
        event: `seller.first_${mode}_payment`,
        severity: "info",
        body: `A seller got their first ${mode} payment`,
        attributes: { "zepay.merchant_id": after.intent.merchantId, "zepay.mode": mode }
      }
    ]
  })
