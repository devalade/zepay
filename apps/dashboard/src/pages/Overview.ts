import { Component, Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { DateTime } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { CurrencyCode, PaymentIntent, PaymentMethod } from "@zepay/domain"
import {
  Amount,
  Badge,
  EmptyState,
  Icon,
  IdChip,
  PageHead,
  RelativeTime,
  Section
} from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PaymentStatus } from "#components/PaymentStatus"
import { formatAmount, formatCount, formatRate, shortRef } from "#domain/money"
import { ListConnectors } from "#queries/connectors"
import { GetOverview } from "#queries/analytics"
import { ListPayments } from "#queries/payments"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { AppRoute, paymentsRoute } from "../routes.ts"

const methodIcon = (method: PaymentMethod | undefined): IconName => {
  switch (method?._tag) {
    case "mobile_money":
      return "mobile"
    case "bank_transfer":
      return "bank"
    case "wallet_redirect":
      return "wallet"
    default:
      return "card"
  }
}

const providerOf = (payment: PaymentIntent, labelOf: (id: string) => string): string => {
  const attempt = payment.attempts.at(-1)
  return attempt === undefined ? "Not routed" : labelOf(attempt.connectorAccountId)
}

interface CurrencyRow {
  readonly currency: CurrencyCode
  readonly volume: bigint | undefined
  readonly count: number
}

export const OverviewNoDeps = Html.component({
  name: "Overview",
  props: Schema.Struct({
    merchant: Schema.String,
    mode: Schema.Literals(["test", "live"]),
    demo: Schema.Boolean
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    overview: { query: GetOverview, args: () => ({}) },
    previous: {
      query: GetOverview,
      args: ({ queries }) => {
        if (!AsyncResult.isSuccess(queries.overview)) {
          return undefined
        }
        const from = DateTime.toEpochMillis(queries.overview.value.window.from)
        const to = DateTime.toEpochMillis(queries.overview.value.window.to)
        const span = to - from
        return {
          from: DateTime.fromDateUnsafe(new Date(from - span)),
          to: DateTime.fromDateUnsafe(new Date(from))
        }
      }
    },
    connectors: { query: ListConnectors, args: () => ({}) },
    payments: { query: ListPayments, args: () => ({ limit: 100 }) },
    endpoints: { query: ListWebhookEndpoints, args: () => ({ limit: 50 }) }
  }
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title("Overview")],
  view: (h) => {
    const connectors = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: string): string =>
      connectors.find((candidate) => candidate.id === id)?.label ?? `Account ${shortRef(id)}`

    return h.div.class("page").children(
      PageHead(h, {
        title: `Good evening, ${h.props.merchant}`,
        subtitle: "What your payment stack did in the last 30 days.",
        actions: h.span.class("page-mode").children(
          Badge(h, h.props.demo ? "Demo data" : h.props.mode === "live" ? "Live keys" : "Test keys", h.props.mode === "live" ? "ok" : "accent")
        )
      }),
      AsyncResult.matchWithError(h.queries.overview, {
        onInitial: () => LoadingBlock(h, "Loading the overview…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: overview, waiting }) => {
          const allPayments = AsyncResult.isSuccess(h.queries.payments) ? h.queries.payments.value.data : []
          const recent = allPayments.slice(0, 5)
          const endpointList = AsyncResult.isSuccess(h.queries.endpoints) ? h.queries.endpoints.value.data : []

          const counts = new Map<CurrencyCode, number>()
          for (const payment of allPayments) {
            counts.set(payment.amount.currency, (counts.get(payment.amount.currency) ?? 0) + 1)
          }
          const volumeByCurrency = new Map(overview.volume.map((entry) => [entry.currency, entry.amount]))
          const currencies: ReadonlyArray<CurrencyRow> = Array.from(
            new Set<CurrencyCode>([...volumeByCurrency.keys(), ...counts.keys()])
          )
            .map((currency) => ({
              currency,
              volume: volumeByCurrency.get(currency),
              count: counts.get(currency) ?? 0
            }))
            .sort((left, right) => {
              const leftVolume = left.volume ?? 0n
              const rightVolume = right.volume ?? 0n
              if (leftVolume === rightVolume) {
                return left.currency < right.currency ? -1 : 1
              }
              return leftVolume > rightVolume ? -1 : 1
            })

          const primaryRow = currencies[0]
          const primary = primaryRow ?? { currency: "NGN" as CurrencyCode, volume: 0n, count: 0 }
          const primaryText = formatAmount(primary.volume ?? 0n, primary.currency)
          const [whole, fraction] = primaryText.split(".")

          const previousVolume =
            AsyncResult.isSuccess(h.queries.previous)
              ? h.queries.previous.value.volume.find((entry) => entry.currency === primary.currency)?.amount
              : undefined
          const currentVolume = primary.volume ?? 0n
          const deltaPercent =
            previousVolume === undefined || previousVolume === 0n
              ? undefined
              : ((Number(currentVolume) - Number(previousVolume)) / Number(previousVolume)) * 100

          const rates = new Map<string, { readonly payments: number; readonly rate: number }>()
          for (const row of overview.byConnector) {
            rates.set(row.connectorAccountId, { payments: row.payments, rate: row.authorizationRate })
          }
          const providers = connectors
            .slice()
            .sort((left, right) => {
              const leftRate = rates.get(left.id)
              const rightRate = rates.get(right.id)
              return (rightRate?.payments ?? 0) - (leftRate?.payments ?? 0)
            })
          const openBreakers = providers.filter((provider) => {
            const row = rates.get(provider.id)
            return (
              provider.status === "enabled" &&
              row !== undefined &&
              row.payments >= 3 &&
              row.rate < 0.5
            )
          })
          const declineCount = overview.byErrorClass.find((entry) => entry.code === "payment_declined")?.count ?? 0
          const disabledEndpoint = endpointList.find((endpoint) => endpoint.status === "disabled")

          return h.div.class("overview").attr("aria-busy", String(waiting)).children(
            h.section.class("hero").children(
              h.div.class("hero-top").children(
                h.p.class("hero-label").children("Captured · last 30 days"),
                deltaPercent === undefined
                  ? h.span.class("hero-delta").children("New in this period")
                  : h.span.class("hero-delta").children(
                      Icon(h, { name: deltaPercent >= 0 ? "tradeUp" : "tradeDown", size: 16 }),
                      `${deltaPercent >= 0 ? "+" : ""}${deltaPercent.toFixed(1)}% vs prior period`
                    )
              ),
              h.div.class("hero-value").children(
                h.span.class("hero-currency").children(primary.currency),
                h.span.class("hero-number").children(
                  whole,
                  fraction === undefined ? undefined : h.span.class("hero-fraction").children(`.${fraction}`)
                )
              ),
              h.p.class("hero-note").children(
                `${formatCount(overview.authorized)} of ${formatCount(overview.payments)} payments authorized · ${formatRate(overview.authorizationRate)}`
              ),
              h.div.class("hero-actions").children(
                h.a.class("hero-action").attr("href", AppRoute.print(paymentsRoute)).children(
                  Icon(h, { name: "link", size: 16 }),
                  "Create payment"
                ),
                h.a.class("hero-action").attr("href", AppRoute.print(AppRoute.Refunds())).children(
                  Icon(h, { name: "refunds", size: 16 }),
                  "Refund"
                ),
                h.a
                  .class("hero-action")
                  .attr("href", `${AppRoute.print(AppRoute.Connectors())}#add-provider`)
                  .children(Icon(h, { name: "providers", size: 16 }), "Add provider"),
                h.a.class("hero-action").attr("href", AppRoute.print(AppRoute.Routing())).children(
                  Icon(h, { name: "routing", size: 16 }),
                  "Edit routing"
                )
              )
            ),
            h.div.class("currency-row").children(
              currencies.map((row) => {
                const volume = row.volume ?? 0n
                return h.div.key(row.currency).class("currency-card").children(
                  h.div.class("currency-head").children(
                    h.span.class("currency-code").children(row.currency),
                    h.span.class("currency-count").children(
                      `${formatCount(row.count)} ${row.count === 1 ? "payment" : "payments"}`
                    )
                  ),
                  h.p.class("currency-amount", volume === 0n && "is-zero").children(
                    formatAmount(volume, row.currency)
                  )
                )
              }),
              h.a
                .class("currency-add")
                .attr("href", `${AppRoute.print(AppRoute.Connectors())}#add-provider`)
                .children(Icon(h, { name: "plus", size: 16 }), "Add currency")
            ),
            h.div.class("overview-grid").children(
              h.div.class("overview-main").children(
                Section(h, {
                  title: "Recent payments",
                  subtitle: "Newest first, with the account that answered",
                  flush: true,
                  actions: h.a.class("ds-btn ds-btn-sm ds-btn-ghost").attr("href", AppRoute.print(paymentsRoute)).children(
                    "View all",
                    Icon(h, { name: "arrowRight", size: 16 })
                  ),
                  children:
                    recent.length === 0
                      ? EmptyState(h, {
                          title: "No payments yet",
                          hint: "Create a payment with the API and it appears here.",
                          icon: "payments"
                        })
                      : h.table.class("ds-table", "payments-table").children(
                          h.thead.children(
                            h.tr.children(
                              h.th.children("Payment"),
                              h.th.class("cell-provider").children("Provider"),
                              h.th.children("Status"),
                              h.th.class("num").children("Amount")
                            )
                          ),
                          h.tbody.children(
                            recent.map((payment) =>
                              h.tr.key(payment.id).children(
                                h.td.children(
                                  h.div.class("ds-cell-main").children(
                                    h.span.class("ds-method-icon").children(
                                      Icon(h, { name: methodIcon(payment.paymentMethod), size: 16 })
                                    ),
                                    h.div.class("ds-cell-stack").children(
                                      h.span.class("ds-cell-title").children(
                                        h.a
                                          .attr(
                                            "href",
                                            AppRoute.print(AppRoute.Payment({ params: { id: payment.id } }))
                                          )
                                          .children(payment.description ?? "Payment")
                                      ),
                                      h.span.class("ds-cell-meta").children(
                                        IdChip(h, {
                                          key: payment.id,
                                          props: { value: payment.id, href: AppRoute.print(AppRoute.Payment({ params: { id: payment.id } })) }
                                        }),
                                        RelativeTime(h, payment.createdAt)
                                      )
                                    )
                                  )
                                ),
                                h.td.class("cell-provider").children(
                                  h.span.class("ds-inline-meta").children(providerOf(payment, labelOf))
                                ),
                                h.td.class("cell-status").children(PaymentStatus(h, payment)),
                                h.td.class("num cell-amount").children(
                                  Amount(h, {
                                    code: payment.amount.currency,
                                    value: formatAmount(payment.amount.amount, payment.amount.currency)
                                  })
                                )
                              )
                            )
                          )
                        )
                }),
                h.div.class("quick-grid").children(
                  h.a.class("quick-tile").attr("href", AppRoute.print(paymentsRoute)).children(
                    h.span.class("quick-icon").children(Icon(h, { name: "link", size: 18 })),
                    h.span.class("quick-copy").children(
                      h.span.class("quick-title").children(
                        h.span.class("quick-label-full").children("Create payment link"),
                        h.span.class("quick-label-short").children("Payment link")
                      ),
                      h.span.class("quick-hint").children("Start a payment and share its checkout link.")
                    )
                  ),
                  h.a
                    .class("quick-tile")
                    .attr("href", `${AppRoute.print(AppRoute.Connectors())}#add-provider`)
                    .children(
                      h.span.class("quick-icon").children(Icon(h, { name: "providers", size: 18 })),
                      h.span.class("quick-copy").children(
                        h.span.class("quick-title").children(
                          h.span.class("quick-label-full").children("Add provider account"),
                          h.span.class("quick-label-short").children("Add provider")
                        ),
                        h.span.class("quick-hint").children("Connect another provider to widen routing.")
                      )
                    ),
                  h.a
                    .class("quick-tile")
                    .attr("href", `${AppRoute.print(AppRoute.Routing())}#simulator`)
                    .children(
                      h.span.class("quick-icon").children(Icon(h, { name: "chart", size: 18 })),
                      h.span.class("quick-copy").children(
                        h.span.class("quick-title").children(
                          h.span.class("quick-label-full").children("Simulate routing"),
                          h.span.class("quick-label-short").children("Simulate")
                        ),
                        h.span.class("quick-hint").children("See where a payment lands before you ship a rule.")
                      )
                    ),
                  h.a
                    .class("quick-tile")
                    .attr("href", `${AppRoute.print(AppRoute.Webhooks())}#replay`)
                    .children(
                      h.span.class("quick-icon").children(Icon(h, { name: "reload", size: 18 })),
                      h.span.class("quick-copy").children(
                        h.span.class("quick-title").children(
                          h.span.class("quick-label-full").children("Replay webhook"),
                          h.span.class("quick-label-short").children("Replay webhook")
                        ),
                        h.span.class("quick-hint").children("Send a delivery again from its id.")
                      )
                    )
                )
              ),
              h.aside.class("rail").children(
                Section(h, {
                  title: "Provider health",
                  subtitle: "Auth rate",
                  actions: h.a.class("ds-btn ds-btn-sm ds-btn-ghost").attr("href", AppRoute.print(AppRoute.Connectors())).children(
                    "View all"
                  ),
                  children:
                    providers.length === 0
                      ? EmptyState(h, {
                          title: "No provider accounts",
                          hint: "Add one to start routing payments.",
                          icon: "providers"
                        })
                      : h.div.class("provider-list").children(
                          providers.map((provider) => {
                            const row = rates.get(provider.id)
                            const rate = row?.rate
                            const breakerOpen = openBreakers.some((candidate) => candidate.id === provider.id)
                            return h.div.key(provider.id).class("provider-row").children(
                              h.div.class("provider-head").children(
                                h.a
                                  .class("provider-name")
                                  .attr(
                                    "href",
                                    AppRoute.print(
                                      AppRoute.Payments({ search: { connectorAccountId: provider.id } })
                                    )
                                  )
                                  .children(provider.label ?? provider.connector),
                                h.span.class("provider-rate").children(rate === undefined ? "—" : formatRate(rate))
                              ),
                              h.div.class("ds-bar-track").children(
                                h.div
                                  .class("ds-bar-fill", breakerOpen && "ds-bar-fill-low")
                                  .style({ width: `${Math.max(3, Math.round((rate ?? 0) * 100))}%` })
                              ),
                              h.div.class("provider-foot").children(
                                h.span.children(`${formatCount(row?.payments ?? 0)} payments`),
                                h.span
                                  .class("breaker", breakerOpen && "open", provider.status === "disabled" && "disabled")
                                  .children(
                                    h.span.class("ds-live-dot"),
                                    provider.status === "disabled"
                                      ? "Disabled"
                                      : breakerOpen
                                        ? "Breaker open"
                                        : "Healthy"
                                  )
                              )
                            )
                          })
                        )
                }),
                Section(h, {
                  title: "Needs attention",
                  subtitle: "Last 30 days",
                  children: h.div.class("attention-list").children(
                    declineCount === 0
                      ? h.div.class("attention-item").children(
                          h.span.class("attention-icon ok").children(Icon(h, { name: "checkCircle", size: 16 })),
                          h.div.class("attention-copy").children(
                            h.p.class("attention-title").children("No decline spike"),
                            h.p.class("attention-hint").children("Declines are within the usual band.")
                          )
                        )
                      : h.div.class("attention-item").children(
                          h.span.class("attention-icon").children(Icon(h, { name: "alert", size: 16 })),
                          h.div.class("attention-copy").children(
                            h.p.class("attention-title").children("Decline spike"),
                            h.p.class("attention-hint").children(
                              `${formatCount(declineCount)} declined ${declineCount === 1 ? "payment" : "payments"} in this window.`
                            )
                          )
                        ),
                    openBreakers.length === 0
                      ? undefined
                      : openBreakers.slice(0, 1).map((provider) =>
                          h.div.key(provider.id).class("attention-item").children(
                            h.span.class("attention-icon danger").children(Icon(h, { name: "alertDiamond", size: 16 })),
                            h.div.class("attention-copy").children(
                              h.p.class("attention-title").children("Circuit breaker open"),
                              h.p.class("attention-hint").children(
                                `${provider.label ?? provider.connector} is out of routing after repeated failures.`
                              )
                            )
                          )
                        ),
                    disabledEndpoint === undefined
                      ? undefined
                      : h.div.class("attention-item").children(
                          h.span.class("attention-icon danger").children(Icon(h, { name: "alertDiamond", size: 16 })),
                          h.div.class("attention-copy").children(
                            h.p.class("attention-title").children("Webhook endpoint disabled"),
                            h.p.class("attention-hint").children(
                              `${disabledEndpoint.description ?? disabledEndpoint.url} is not receiving events.`
                            )
                          )
                        )
                  )
                }),
                h.section.class("ds-card", "help-card").children(
                  h.header.class("ds-section-head").children(
                    h.div.class("ds-section-copy").children(
                      h.h2.class("ds-section-title").children("Need a hand?")
                    )
                  ),
                  h.div.class("ds-card-body").children(
                    h.div.class("help-copy").children(
                      h.span.class("help-icon").children(Icon(h, { name: "help", size: 16 })),
                      h.p.class("help-hint").children("Every error code has its own next step."),
                      h.span.class("help-label").children("Need a hand?"),
                      h.a.class("help-link").attr("href", AppRoute.print(AppRoute.Errors())).children(
                        "Open the error guide",
                        Icon(h, { name: "arrowUpRight", size: 16 })
                      )
                    )
                  )
                )
              )
            )
          )
        }
      })
    )
  }
})

export const Overview = OverviewNoDeps.pipe(
  Component.provide([
    GetOverview.layer,
    ListConnectors.layer,
    ListPayments.layer,
    ListWebhookEndpoints.layer
  ])
)
