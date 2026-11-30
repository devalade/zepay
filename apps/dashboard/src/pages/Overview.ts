import { Component, Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { DateTime } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { CurrencyCode } from "@zepay/domain"
import {
  Amount,
  countLabel,
  CurrencyFlag,
  EmptyState,
  Icon,
  IdChip,
  RelativeTime,
  Section
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PaymentMethodIcon } from "#components/PaymentMethodIcon"
import { PaymentStatus } from "#components/PaymentStatus"
import { ProviderBrand, ProviderName } from "#components/ProviderName"
import { formatAmount, formatCount, formatRate } from "#domain/money"
import { ListConnectors } from "#queries/connectors"
import { GetOverview } from "#queries/analytics"
import { GetSubscriptionCounts } from "#queries/subscriptions"
import { ListPayments } from "#queries/payments"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { AppRoute, paymentsRoute } from "../routes.ts"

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
    demo: Schema.Boolean,
    country: Schema.String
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
    endpoints: { query: ListWebhookEndpoints, args: () => ({ limit: 50 }) },
    subscriptionCounts: { query: GetSubscriptionCounts, args: () => ({}) }
  }
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title("Overview")],
  view: (h) => {
    const connectors = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []

    return h.div.class("page").children(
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
          const costs = new Map<string, (typeof overview.byConnector)[number]>()
          for (const row of overview.byConnector) {
            rates.set(row.connectorAccountId, { payments: row.payments, rate: row.authorizationRate })
            costs.set(row.connectorAccountId, row)
          }
          const feesInPrimary = overview.byConnector
            .filter((row) => row.fees.currency === primary.currency)
            .reduce((total, row) => total + row.fees.amount, 0n)
          const recoveredInPrimary =
            overview.recovered.find((entry) => entry.currency === primary.currency)?.amount ?? 0n
          const feesEstimated = overview.byConnector.some(
            (row) => row.fees.currency === primary.currency && row.estimatedShare > 0
          )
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
          const recurring = AsyncResult.isSuccess(h.queries.subscriptionCounts)
            ? h.queries.subscriptionCounts.value
            : undefined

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
                `${formatCount(overview.authorized)} of ${countLabel(overview.payments, "payment")} authorized · ${formatRate(overview.authorizationRate)} · Fees ${formatAmount(feesInPrimary, primary.currency)}`,
                feesEstimated ? h.span.class("ds-est").children("est.") : undefined,
                ` · Recovered ${formatAmount(recoveredInPrimary, primary.currency)}`
              )
            ),
            h.div.class("currency-row").children(
              currencies.flatMap((row) => {
                if (row.currency === primary.currency) {
                  return []
                }
                const volume = row.volume ?? 0n
                return [
                  h.div.key(row.currency).class("currency-card").children(
                    h.div.class("currency-head").children(
                      h.span.class("currency-label").children(
                        CurrencyFlag(h, { currency: row.currency, country: h.props.country }),
                        h.span.class("currency-code").children(row.currency)
                      ),
                      h.span.class("currency-count").children(
                        countLabel(row.count, "payment")
                      )
                    ),
                    h.p.class("currency-amount", volume === 0n && "is-zero").children(
                      formatAmount(volume, row.currency)
                    )
                  )
                ]
              }),
              h.div.key("recurring").class("currency-card").children(
                h.div.class("currency-head").children(
                  h.span.class("currency-code").children("Recurring"),
                  h.span.class("currency-count").children(
                    recurring === undefined
                      ? "Not loaded"
                      : `${formatCount(recurring.active + recurring.canceling)} paying`
                  )
                ),
                h.p
                  .class(
                    "currency-amount",
                    (recurring?.mrr.amount ?? 0n) === 0n && "is-zero"
                  )
                  .children(
                    recurring === undefined
                      ? "—"
                      : formatAmount(recurring.mrr.amount, recurring.mrr.currency)
                  )
              )
            ),
            h.div.class("overview-grid").children(
              h.div.class("overview-main").children(
                Section(h, {
                  title: "Recent payments",
                  flush: true,
                  children:
                    recent.length === 0
                      ? EmptyState(h, {
                          title: "No payments yet",
                          hint: "Payments show up here as soon as you take one.",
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
                            recent.map((payment) => {
                              const attempt = payment.attempts.at(-1)
                              return h.tr.key(payment.id).children(
                                h.td.children(
                                  h.div.class("ds-cell-main").children(
                                    PaymentMethodIcon(h, payment),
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
                                  h.span.class("ds-inline-meta").children(
                                    attempt === undefined
                                      ? "Not routed"
                                      : ProviderName(h, {
                                        accounts: connectors,
                                        accountId: attempt.connectorAccountId
                                      })
                                  )
                                ),
                                h.td.class("cell-status").children(PaymentStatus(h, payment)),
                                h.td.class("num cell-amount").children(
                                  Amount(h, {
                                    code: payment.amount.currency,
                                    value: formatAmount(payment.amount.amount, payment.amount.currency)
                                  })
                                )
                              )
                            })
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
                        h.span.class("quick-hint").children("See where a payment lands before you turn an account off.")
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
                            const costRow = costs.get(provider.id)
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
                                  .children(
                                    ProviderBrand(h, {
                                      connector: provider.connector,
                                      name: provider.label ?? undefined
                                    })
                                  ),
                                h.span.class("provider-rate").children(rate === undefined ? "—" : formatRate(rate))
                              ),
                              h.div.class("ds-bar-track").children(
                                h.div
                                  .class("ds-bar-fill", breakerOpen && "ds-bar-fill-low")
                                  .style({ width: `${Math.max(3, Math.round((rate ?? 0) * 100))}%` })
                              ),
                              h.div.class("provider-cost").children(
                                h.span.children(
                                  `Cost ${formatAmount(costRow?.costPerApproval.amount ?? 0n, costRow?.costPerApproval.currency ?? primary.currency)} / approval`
                                ),
                                h.span.children("·"),
                                h.span.children(
                                  `Rate ${((costRow?.effectiveRateBps ?? 0) / 100).toFixed(2)}%`
                                ),
                                (costRow?.estimatedShare ?? 0) > 0
                                  ? h.span.class("ds-est").children("est.")
                                  : undefined
                              ),
                              costRow?.networkTokens === undefined
                                ? undefined
                                : h.div.class("provider-cost", "provider-token").children(
                                    h.span.children("Approval"),
                                    h.span.children("·"),
                                    h.span.children(
                                      `network token ${formatRate(costRow.networkTokens.withToken.authorizationRate)}`
                                    ),
                                    h.span.children("·"),
                                    h.span.children(
                                      `card ${formatRate(costRow.networkTokens.withoutToken.authorizationRate)}`
                                    )
                                  ),
                              h.div.class("provider-foot").children(
                                h.span.children(countLabel(row?.payments ?? 0, "payment")),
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
                              `${countLabel(declineCount, "declined payment")} in this window.`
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
                })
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
    ListWebhookEndpoints.layer,
    GetSubscriptionCounts.layer
  ])
)
