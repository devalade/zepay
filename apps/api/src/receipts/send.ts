import { Effect, Layer, Option, Schema } from "effect"
import { EmailAddress } from "@zepay/api-spec"
import { PaymentId, PaymentIntent, SubscriptionId, makeMoney } from "@zepay/domain"
import { findMerchant } from "../db/merchants.ts"
import { paymentPaid, paymentRowById } from "../db/payments.ts"
import { productNameOfPayment } from "../db/catalog.ts"
import { findSubscriptionRowById } from "../db/subscriptions.ts"
import { bindingsLayer } from "../env.ts"
import { Mailer, MailerLive, deliverMail } from "../mail/mailer.ts"
import { receiptMail } from "./mail.ts"

const decodePaymentId = Schema.decodeUnknownSync(PaymentId)
const decodeIntent = Schema.decodeUnknownSync(Schema.fromJsonString(PaymentIntent))
const decodeSubscriptionId = Schema.decodeUnknownOption(SubscriptionId)
const decodeEmail = Schema.decodeUnknownOption(EmailAddress)

const subscriptionOfIntent = (db: D1Database, intent: PaymentIntent) =>
  Option.match(decodeSubscriptionId(intent.metadata["subscription_id"]), {
    onNone: () => Effect.succeed(undefined),
    onSome: (id) =>
      Effect.map(findSubscriptionRowById(db, id), (row) =>
        row?.merchant_id === intent.merchantId ? row : undefined
      )
  })

const receiptOf = (env: Env, paymentId: PaymentId) =>
  Effect.gen(function* () {
    const row = yield* paymentRowById(env.DB, paymentId)
    if (row === undefined) {
      return undefined
    }
    const intent = decodeIntent(row.intent_json)
    const subscription = yield* subscriptionOfIntent(env.DB, intent)
    const shopper = [intent.metadata["email"], intent.metadata["subscriber_email"], subscription?.subscriber_email]
      .flatMap((candidate) => Option.toArray(decodeEmail(candidate)))
      .at(0)
      ?.trim()
    const paid = yield* paymentPaid(env.DB, intent.id)
    const merchant = yield* findMerchant(env.DB, intent.merchantId)
    if (shopper === undefined || paid === undefined || merchant === undefined) {
      return undefined
    }
    const product = yield* productNameOfPayment(env.DB, intent, subscription?.product_id)
    return {
      shopper,
      merchantEmail: Option.getOrUndefined(decodeEmail(merchant.email))?.trim(),
      business: merchant.name,
      bought: product ?? intent.description ?? "Payment",
      amount: makeMoney(BigInt(paid.minor), intent.amount.currency),
      method: intent.paymentMethod,
      paidAt: paid.at,
      reference: intent.id
    }
  })

/**
 * Sends the one receipt of a payment. The payment's Durable Object holds the
 * claim, so a redelivered message and a later capture send nothing. A refused
 * mail gives the claim back for the queue to retry. A test payment's receipt
 * goes to the merchant, never to the address the payment names.
 */
export const sendReceipt = (env: Env, id: string): Effect.Effect<"ack" | "retry"> =>
  Effect.gen(function* () {
    const paymentId = decodePaymentId(id)
    const receipt = yield* receiptOf(env, paymentId)
    if (receipt === undefined) {
      return "ack" as const
    }
    const stub = env.PAYMENT.get(env.PAYMENT.idFromName(paymentId))
    const claim = yield* Effect.promise(() => stub.claimReceipt())
    if (claim === null) {
      return "ack" as const
    }
    const test = claim.keyMode === "test"
    const { shopper, merchantEmail, ...facts } = receipt
    const to = test ? merchantEmail : shopper
    if (to === undefined) {
      return "ack" as const
    }
    const mailer = yield* Mailer
    return yield* deliverMail(mailer, receiptMail({ ...facts, to, test })).pipe(
      Effect.as("ack" as const),
      Effect.catchCause((cause) =>
        Effect.logError(`receipt for ${paymentId} failed: ${String(cause)}`).pipe(
          Effect.andThen(Effect.promise(() => stub.releaseReceipt())),
          Effect.as("retry" as const)
        )
      )
    )
  }).pipe(Effect.provide(MailerLive.pipe(Layer.provide(bindingsLayer(env)))))
