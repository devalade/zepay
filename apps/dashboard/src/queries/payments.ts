import { PaymentId, PaymentIntent } from "@zepay/domain"
import {
  PaymentCounts,
  PaymentCountsQuery,
  PaymentListQuery,
  PaymentPage,
  PaymentEventPage
} from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect, Option, Schema } from "effect"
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

// The payments table appends pages behind its scroll sentinel, so one entry
// holds every page the merchant has scrolled to.
export class PagePayments extends Query.InfiniteService<PagePayments>()("dashboard/PagePayments", {
  args: PaymentListQuery,
  page: PaymentPage,
  items: (page) => page.data,
  key: (payment) => payment.id,
  cursor: Schema.String,
  next: (page) =>
    page.hasMore && page.nextCursor !== undefined
      ? Option.some(page.nextCursor)
      : Option.none(),
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PaymentsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query, cursor) =>
        zepay.payments.list({
          ...query,
          ...(Option.isSome(cursor) ? { cursor: cursor.value } : undefined)
        })
    })
  )
}

export class GetPaymentCounts extends Query.Service<GetPaymentCounts>()("dashboard/GetPaymentCounts", {
  args: PaymentCountsQuery,
  success: PaymentCounts,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PaymentsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query) => zepay.payments.counts(query)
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
  args: { limit: Schema.optionalKey(Schema.Int), q: Schema.optionalKey(Schema.String) },
  success: PaymentEventPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [PaymentsTag, RefundsTag, WebhooksTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ limit, q }) =>
        zepay.webhooks.listEvents({
          ...(limit === undefined ? undefined : { limit }),
          ...(q === undefined ? undefined : { q })
        })
    })
  )
}
