import { PaymentId, PaymentIntent } from "@zepay/domain"
import { PaymentListQuery, PaymentPage, PaymentEventPage } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect, Schema } from "effect"
import { PaymentsTag, RefundsTag, WebhooksTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class ListPayments extends Query.Service<ListPayments>()("dashboard/ListPayments", {
  args: PaymentListQuery,
  success: PaymentPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PaymentsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query) => zepay.payments.list(query)
    })
  )
}

export class GetPayment extends Query.Service<GetPayment>()("dashboard/GetPayment", {
  args: { id: PaymentId },
  success: PaymentIntent,
  error: ZepayFailure,
  staleTime: "5 seconds",
  tags: [PaymentsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) => zepay.payments.get(id)
    })
  )
}

// The event feed is the only read of a payment's history the v1 SDK exposes:
// there is no per-payment event endpoint, so pages filter a page of the feed
// by `intentId`.
export class ListEvents extends Query.Service<ListEvents>()("dashboard/ListEvents", {
  args: { limit: Schema.optionalKey(Schema.Int) },
  success: PaymentEventPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PaymentsTag, RefundsTag, WebhooksTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ limit }) => zepay.webhooks.listEvents(limit === undefined ? {} : { limit })
    })
  )
}
