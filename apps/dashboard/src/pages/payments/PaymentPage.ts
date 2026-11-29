import { Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { PaymentId } from "@zepay/domain"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { AlertIcon, ClockIcon, RoutingIcon } from "#components/Icons"
import { KeyValue, Sheet } from "#components/Sheet"
import { formatAmount, formatMoney, formatMoment, formatScore, shortId } from "#domain/money"
import { attemptTone, paymentTone } from "#domain/tone"
import { ListConnectors } from "#queries/connectors"
import { GetPayment, ListEvents } from "#queries/payments"
import { AppRoute } from "../../routes.ts"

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

const tabButton = <M>(
  h: Html.H<M>,
  options: {
    readonly tab: Tab
    readonly current: Tab
    readonly label: string
    readonly message: M
  }
) =>
  h.button
    .class("tab", options.tab === options.current && "tab-current")
    .attr("type", "button")
    .attr("role", "tab")
    .attr("aria-selected", String(options.tab === options.current))
    .on("click", options.message)
    .children(options.label)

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
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortId(id)}`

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
            h.div.class("detail-top").children(
              h.div.class("detail-title").children(
                h.p.class("crumbs").children(
                  h.a.attr("href", AppRoute.print(AppRoute.Payments())).children("Payments"),
                  h.span.children(" / "),
                  h.span.children(shortId(payment.id))
                ),
                h.div.class("detail-heading").children(
                  h.div.class("detail-amount").children(
                    h.span.class("currency").children(payment.amount.currency),
                    h.span.class("amount").children(formatAmount(payment.amount.amount, payment.amount.currency))
                  ),
                  Badge(h, payment.state.replaceAll("_", " "), paymentTone[payment.state])
                ),
                h.p.class("page-hint").children(
                  `${payment.description ?? "No description"} · ${payment.captureMode} capture`
                )
              )
            ),
            h.section.class("card").children(
              h.div.class("card-body card-body-top").children(
                h.div.class("detail-id-row").children(
                  h.span.children("Payment id"),
                  h.code.class("detail-fact-id").children(payment.id)
                ),
                h.div.class("facts-grid").children(
                  h.div.class("detail-fact").children(
                    h.span.children("Provider"),
                    h.span.children(
                      finalAttempt === undefined ? "Not routed" : labelOf(finalAttempt.connectorAccountId)
                    )
                  ),
                  h.div.class("detail-fact").children(
                    h.span.children("Method"),
                    h.span.children(payment.paymentMethod?._tag.replaceAll("_", " ") ?? "none")
                  ),
                  h.div.class("detail-fact").children(
                    h.span.children("Capture mode"),
                    h.span.children(payment.captureMode)
                  ),
                  h.div.class("detail-fact").children(
                    h.span.children("Created"),
                    h.span.children(formatMoment(payment.createdAt))
                  ),
                  h.div.class("detail-fact").children(
                    h.span.children("Merchant"),
                    h.span.children(shortId(payment.merchantId))
                  )
                )
              )
            ),
            h.div.class("columns").children(
              Sheet(h, {
                title: "Attempt timeline · why this provider",
                hint: "One entry per attempt, oldest first, with the routing reason stored with it.",
                children:
                  payment.attempts.length === 0
                    ? EmptyBlock(h, "Not routed yet", "This payment has no attempt, so no routing reason was stored.")
                    : h.div.class("attempts").children(
                        payment.attempts.map((attempt) => (
                          h.article.key(attempt.id).class("attempt").children(
                            h.header.class("attempt-head").children(
                              h.span.class("attempt-connector").children(labelOf(attempt.connectorAccountId)),
                              Badge(h, attempt.result, attemptTone[attempt.result]),
                              h.span.class("hint").children(formatMoment(attempt.createdAt))
                            ),
                            attempt.routingDecision === undefined
                              ? h.p.class("hint").children("No routing reason was stored for this attempt.")
                              : h.div.class("decision").children(
                                  h.p.class("decision-reason").children(
                                    h.span.class("decision-icon").children(RoutingIcon(h)),
                                    attempt.routingDecision.reason
                                  ),
                                  h.p.class("hint").children(
                                    `Strategy ${strategyLabel(attempt.routingDecision.strategy)}`,
                                    attempt.routingDecision.ruleId === undefined
                                      ? ""
                                      : ` · ${attempt.routingDecision.ruleId}`
                                  ),
                                  h.table.class("table table-records").children(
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
                                          h.td.attr("data-label", "Candidate").children(
                                            labelOf(candidate.connectorAccountId)
                                          ),
                                          h.td.class("num").attr("data-label", "Score").children(
                                            formatScore(candidate.score)
                                          ),
                                          h.td.attr("data-label", "Reason").children(candidate.reason)
                                        )
                                      )
                                    )
                                  )
                                ),
                            attempt.error === undefined
                              ? undefined
                              : h.p.class("failure-inline").attr("role", "alert").children(
                                  h.span.children(AlertIcon(h)),
                                  `Provider error ${attempt.error._tag}`,
                                  attempt.error._tag === "ConnectorDeclined"
                                    ? ` · decline ${attempt.error.declineCode} · ${attempt.error.rawMessage}`
                                    : ""
                                )
                          )
                        ))
                      )
              }),
              h.div.class("stack").children(
                Sheet(h, {
                  title: "Payment record",
                  hint: "As the API returned it.",
                  children: KeyValue(h, [
                    ["Capture mode", payment.captureMode],
                    ["Updated", formatMoment(payment.updatedAt)],
                    ["Metadata", JSON.stringify(payment.metadata)]
                  ])
                }),
                h.section.class("rail-card").children(
                  ClockIcon(h),
                  h.p.class("card-title").children("Attempts"),
                  h.p.class("card-hint").children(
                    `${payment.attempts.length} ${payment.attempts.length === 1 ? "attempt" : "attempts"} recorded. Failover only happens after a retryable provider failure.`
                  )
                )
              )
            ),
            h.div.class("tabs").attr("role", "tablist").attr("aria-label", "Payment detail").children(
              tabButton(h, {
                tab: "events",
                current: model.tab,
                label: `Event log (${events.length})`,
                message: PaymentPageMessage.PickedPaymentTab({ tab: "events" })
              }),
              tabButton(h, {
                tab: "ledger",
                current: model.tab,
                label: "Money movement",
                message: PaymentPageMessage.PickedPaymentTab({ tab: "ledger" })
              })
            ),
            model.tab === "events"
              ? Sheet(h, {
                  title: "Event log",
                  hint: "Every change to this payment, in order.",
                  children:
                    events.length === 0
                      ? EmptyBlock(
                          h,
                          "No events in the loaded feed",
                          "The feed is cursor-paged: this payment's events may sit past the first page."
                        )
                      : h.table.class("table table-records").children(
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
                                h.td.class("num").attr("data-label", "#").children(String(event.sequence)),
                                h.td.attr("data-label", "Event").children(event._tag.replaceAll("_", " ")),
                                h.td.attr("data-label", "Occurred").children(formatMoment(event.occurredAt))
                              )
                            )
                          )
                        )
                })
              : undefined,
            model.tab === "ledger"
              ? Sheet(h, {
                  title: "Money movement",
                  hint: "Derived from this payment's events: the v1 SDK exposes no ledger endpoint, so amounts are the event amounts.",
                  children: (() => {
                    const movements = events.flatMap((event) => {
                      switch (event._tag) {
                        case "payment_authorized":
                          return [{ key: event.eventId, label: "authorized", amount: formatMoney(event.amount) }]
                        case "payment_captured":
                          return [{ key: event.eventId, label: "captured", amount: formatMoney(event.amount) }]
                        case "refund_recorded":
                          return [
                            {
                              key: event.eventId,
                              label: "refunded",
                              amount: `-${formatMoney(event.refund.amount)}`
                            }
                          ]
                        default:
                          return []
                      }
                    })
                    return movements.length === 0
                      ? EmptyBlock(h, "No money movement", "This payment has not authorized, captured or refunded.")
                      : h.table.class("table").children(
                          h.thead.children(
                            h.tr.children(h.th.children("Movement"), h.th.class("num").children("Amount"))
                          ),
                          h.tbody.children(
                            movements.map((movement) =>
                              h.tr.key(movement.key).children(
                                h.td.children(movement.label),
                                h.td.class("num").children(movement.amount)
                              )
                            )
                          )
                        )
                  })()
                })
              : undefined
          )
        }
      })
    )
  }
})

export const PaymentPage = PaymentPageNoDeps.pipe(
  Component.provide([GetPayment.layer, ListEvents.layer, ListConnectors.layer])
)
