import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { PaymentId } from "@zepay/domain"
import {
  AbsoluteTime,
  Amount,
  Badge,
  EmptyState,
  Facts,
  Icon,
  IdChip,
  KeyValue,
  PageHead,
  RelativeTime,
  Section,
  Tabs
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PaymentStatus } from "#components/PaymentStatus"
import { formatAmount, formatScore, shortId, shortRef } from "#domain/money"
import { declineReason } from "#domain/status"
import { attemptTone } from "#domain/tone"
import { ListConnectors } from "#queries/connectors"
import { GetPayment, ListEvents } from "#queries/payments"

const strategyLabel = (strategy: string): string => {
  switch (strategy) {
    case "rule":
      return "rule"
    case "volume_split":
      return "weighted split"
    case "bandit":
      return "success-rate learning"
    default:
      return strategy.replaceAll("_", " ")
  }
}

const tabs = ["events", "ledger"] as const

const Tab = Schema.Literals(tabs)

type Tab = typeof Tab.Type

export const PaymentPageMessage = UiSchema.TaggedEnum({
  PickedPaymentTab: { tab: Tab }
})

export const PaymentPageNoDeps = Html.component({
  name: "PaymentPage",
  props: Schema.Struct({ id: PaymentId }),
  model: Schema.Struct({ tab: Tab }),
  message: PaymentPageMessage,
  queries: {
    payment: { query: GetPayment, args: ({ props }) => ({ id: props.id }) },
    events: { query: ListEvents, args: () => ({ limit: 100 }) },
    connectors: { query: ListConnectors, args: () => ({}) }
  }
}).make({
  init: () => ({ tab: "events" }),
  update: ($, message) => PaymentPageMessage.match(message, { PickedPaymentTab: ({ tab }) => $.evolve({ tab }) }),
  head: ({ props }) => [Head.title(`Payment ${shortId(props.id)}`)],
  view: (h, model) => {
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: string): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortRef(id)}`

    return h.div.class("page").children(
      AsyncResult.matchWithError(h.queries.payment, {
        onInitial: () => LoadingBlock(h, "Loading the payment…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: payment }) => {
          const events = AsyncResult.isSuccess(h.queries.events)
            ? h.queries.events.value.data
                .filter((event) => event.intentId === payment.id)
                .slice()
                .sort((left, right) => left.sequence - right.sequence)
            : []
          const finalAttempt = payment.attempts.at(-1)

          return h.div.class("stack").children(
            PageHead(h, {
              title: payment.description ?? "Payment",
              actions: [
                Amount(h, {
                  code: payment.amount.currency,
                  value: formatAmount(payment.amount.amount, payment.amount.currency),
                  className: "ds-page-amount"
                }),
                PaymentStatus(h, payment)
              ]
            }),
            Section(h, {
              title: "Payment record",
              children: h.div.children(
                Facts(h, [
                  ["Merchant", IdChip(h, { key: "merchant-id", props: { value: payment.merchantId, href: "" } })],
                  ["Provider", finalAttempt === undefined ? "Not routed" : labelOf(finalAttempt.connectorAccountId)],
                  ["Created", RelativeTime(h, payment.createdAt)],
                  ["Updated", AbsoluteTime(h, payment.updatedAt)],
                  ["Capture mode", payment.captureMode]
                ]),
                h.div.class("ds-card-divider"),
                KeyValue(h, [
                  ["Metadata", h.code.children(JSON.stringify(payment.metadata))]
                ])
              )
            }),
            h.div.class("detail-grid").children(
              Section(h, {
                title: "Attempt timeline",
                subtitle: "Why this provider",
                children:
                  payment.attempts.length === 0
                    ? EmptyState(h, {
                        title: "Not routed yet",
                        hint: "This payment has not been sent to a provider.",
                        icon: "routing"
                      })
                    : h.div.class("attempts").children(
                        payment.attempts.map((attempt) => (
                          h.article.key(attempt.id).class("attempt").children(
                            h.header.class("attempt-head").children(
                              h.span.class("attempt-connector").children(labelOf(attempt.connectorAccountId)),
                              Badge(h, attempt.result, attemptTone[attempt.result]),
                              h.span.class("ds-inline-meta").children(
                                RelativeTime(h, attempt.createdAt)
                              )
                            ),
                            attempt.routingDecision === undefined
                              ? h.p.class("ds-hint").children("No routing reason was recorded for this attempt.")
                              : h.div.class("decision").children(
                                  h.p.class("decision-reason").children(
                                    Icon(h, { name: "routing", size: 16 }),
                                    attempt.routingDecision.reason
                                  ),
                                  h.p.class("ds-inline-meta").children(
                                    `Strategy ${strategyLabel(attempt.routingDecision.strategy)}`,
                                    attempt.routingDecision.ruleId === undefined
                                      ? ""
                                      : ` · ${attempt.routingDecision.ruleId}`
                                  ),
                                  h.table.class("ds-table ds-table-sm attempt-table").children(
                                    h.thead.children(
                                      h.tr.children(
                                        h.th.children("Ranked candidate"),
                                        h.th.class("num").children("Score"),
                                        h.th.children("Reason")
                                      )
                                    ),
                                    h.tbody.children(
                                      attempt.routingDecision.candidates.map((candidate) =>
                                        h.tr.key(candidate.connectorAccountId).children(
                                          h.td.children(labelOf(candidate.connectorAccountId)),
                                          h.td.class("num").children(formatScore(candidate.score)),
                                          h.td.children(
                                            h.span.class("ds-inline-meta").children(candidate.reason)
                                          )
                                        )
                                      )
                                    )
                                  )
                                ),
                            attempt.error === undefined
                              ? undefined
                              : h.p.class("failure-inline").attr("role", "alert").children(
                                  Icon(h, { name: "alertDiamond", size: 16 }),
                                  attempt.error._tag === "ConnectorDeclined"
                                    ? `Declined · ${attempt.error.declineCode} · ${attempt.error.rawMessage}`
                                    : "The provider did not answer"
                                )
                          )
                        ))
                      )
              }),
              Section(h, {
                title: "Outcome",
                children: h.div.class("ds-metrics").children(
                  h.div.class("ds-metric").children(
                    h.span.class("ds-metric-label").children("Attempts"),
                    h.span.class("ds-metric-value").children(String(payment.attempts.length))
                  ),
                  h.div.class("ds-metric").children(
                    h.span.class("ds-metric-label").children("Final outcome"),
                    h.span.class("ds-metric-value").children(finalAttempt?.result ?? "none")
                  )
                )
              })
            ),
            payment.recovery === undefined
              ? undefined
              : Section(h, {
                  title: "Recovery",
                  children: h.div.class("stack").children(
                    KeyValue(h, [
                      [
                        "Started",
                        AbsoluteTime(h, payment.recovery.startedAt)
                      ],
                      [
                        "Next try",
                        payment.recovery.nextTryAt === undefined
                          ? payment.recovery.stopReason === "recovered"
                            ? "Recovered"
                            : payment.recovery.stopReason === "canceled"
                              ? "Canceled"
                              : "No more tries"
                          : AbsoluteTime(h, payment.recovery.nextTryAt)
                      ]
                    ]),
                    payment.recovery.tries.length === 0
                      ? undefined
                      : h.table.class("ds-table ds-table-sm attempt-table").children(
                          h.thead.children(
                            h.tr.children(
                              h.th.class("num").children("#"),
                              h.th.children("Tried"),
                              h.th.children("Provider"),
                              h.th.children("Decline")
                            )
                          ),
                          h.tbody.children(
                            payment.recovery.tries.map((entry, index) =>
                              h.tr.key(`${payment.id}-recovery-${index}`).children(
                                h.td.class("num").children(String(index + 1)),
                                h.td.children(AbsoluteTime(h, entry.at)),
                                h.td.children(
                                  entry.connectorAccountId === undefined
                                    ? "—"
                                    : labelOf(entry.connectorAccountId)
                                ),
                                h.td.children(
                                  entry.declineCode === undefined
                                    ? "—"
                                    : declineReason[entry.declineCode]
                                )
                              )
                            )
                          )
                        )
                  )
                }),
            Tabs(h, {
              label: "Payment detail",
              value: model.tab,
              items: [
                { value: "events" as const, label: `Event log (${events.length})`, icon: "activity" },
                { value: "ledger" as const, label: "Money movement", icon: "receipt" }
              ],
              onPick: (tab) => PaymentPageMessage.PickedPaymentTab({ tab })
            }),
            model.tab === "events"
              ? Section(h, {
                  title: "Event log",
                  subtitle: "Every change, in order",
                  flush: true,
                  children:
                    events.length === 0
                      ? EmptyState(h, {
                          title: "No events yet",
                          hint: "Events appear here as the payment moves.",
                          icon: "activity"
                        })
                      : h.table.class("ds-table ds-table-sm attempt-table").children(
                          h.thead.children(
                            h.tr.children(
                              h.th.class("num").children("#"),
                              h.th.children("Event"),
                              h.th.children("Occurred")
                            )
                          ),
                          h.tbody.children(
                            events.map((event) =>
                              h.tr.key(event.eventId).children(
                                h.td.class("num").children(String(event.sequence)),
                                h.td.children(event._tag.replaceAll("_", " ")),
                                h.td.children(AbsoluteTime(h, event.occurredAt))
                              )
                            )
                          )
                        )
                })
              : Section(h, {
                  title: "Money movement",
                  flush: true,
                  children: (() => {
                    const movements = events.flatMap((event) => {
                      switch (event._tag) {
                        case "payment_authorized":
                          return [{ key: event.eventId, label: "authorized", amount: event.amount }]
                        case "payment_captured":
                          return [{ key: event.eventId, label: "captured", amount: event.amount }]
                        case "refund_recorded":
                          return [{ key: event.eventId, label: "refunded", amount: event.refund.amount }]
                        default:
                          return []
                      }
                    })
                    return movements.length === 0
                      ? EmptyState(h, {
                          title: "No money movement",
                          hint: "This payment has not authorized, captured or refunded.",
                          icon: "money"
                        })
                      : h.table.class("ds-table ds-table-sm attempt-table").children(
                          h.thead.children(
                            h.tr.children(h.th.children("Movement"), h.th.class("num").children("Amount"))
                          ),
                          h.tbody.children(
                            movements.map((movement) =>
                              h.tr.key(movement.key).children(
                                h.td.children(movement.label),
                                h.td.class("num").children(
                                  Amount(h, {
                                    code: movement.amount.currency,
                                    value: formatAmount(movement.amount.amount, movement.amount.currency)
                                  })
                                )
                              )
                            )
                          )
                        )
                  })()
                })
          )
        }
      })
    )
  }
})

export const PaymentPage = PaymentPageNoDeps.pipe(
  Component.provide([GetPayment.layer, ListEvents.layer, ListConnectors.layer])
)
