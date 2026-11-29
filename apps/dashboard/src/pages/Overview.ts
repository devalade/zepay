import { Component, Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { DateTime } from "effect"
import { AsyncResult } from "effect/reactivity"
import type { CurrencyCode, PaymentIntent, PaymentMethod } from "@zepay/domain"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import {
  AlertIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  ArrowUpRightIcon,
  BankIcon,
  CardIcon,
  CheckIcon,
  HelpIcon,
  LinkIcon,
  MobileMoneyIcon,
  PlusIcon,
  ProvidersIcon,
  ReplayIcon,
  RefundsIcon,
  RoutingIcon,
  SimulateIcon,
  WalletIcon
} from "#components/Icons"
import { LinkMore } from "#components/Sheet"
import { formatAmount, formatCount, formatDay, formatMoney, formatRate, shortId } from "#domain/money"
import { paymentTone } from "#domain/tone"
import { ListConnectors } from "#queries/connectors"
import { GetOverview } from "#queries/analytics"
import { ListPayments } from "#queries/payments"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { AppRoute, paymentsRoute } from "../routes.ts"

const flagOf = (currency: CurrencyCode): string => {
  switch (currency) {
    case "NGN":
      return "🇳🇬"
    case "GHS":
      return "🇬🇭"
    case "KES":
      return "🇰🇪"
    case "XOF":
      return "🌍"
    case "EUR":
      return "🇪🇺"
    case "USD":
      return "🇺🇸"
    case "ZAR":
      return "🇿🇦"
    case "GBP":
      return "🇬🇧"
    default:
      return "•"
  }
}

const methodIcon = <M>(h: Html.H<M>, method: PaymentMethod | undefined) => {
  switch (method?._tag) {
    case "card":
      return CardIcon(h)
    case "mobile_money":
      return MobileMoneyIcon(h)
    case "bank_transfer":
      return BankIcon(h)
    case "wallet_redirect":
      return WalletIcon(h)
    default:
      return CardIcon(h)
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
      connectors.find((candidate) => candidate.id === id)?.label ?? `Account ${shortId(id)}`

    return h.div.class("page").children(
      h.div.class("overview-top").children(
        h.div.class("greeting").children(
          h.h1.children(`Good evening, ${h.props.merchant}`),
          h.p.children("Here is what your payment stack did in the last 30 days.")
        ),
        h.span.class("status-chip").children(
          h.span.class("dot"),
          h.props.demo ? "Demo data · Test mode" : `Keys active · ${h.props.mode === "live" ? "Live mode" : "Test mode"}`
        )
      ),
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
          const currencies: ReadonlyArray<CurrencyRow> = Array.from(counts, ([currency, count]) => ({
            currency,
            volume: volumeByCurrency.get(currency),
            count
          }))
            .sort((left, right) => {
              const leftVolume = left.volume ?? 0n
              const rightVolume = right.volume ?? 0n
              if (leftVolume === rightVolume) {
                return left.currency < right.currency ? -1 : 1
              }
              return leftVolume > rightVolume ? -1 : 1
            })
            .slice(0, 4)

          const primaryRow = currencies[0]
          const primary = primaryRow ?? { currency: "NGN", volume: 0n, count: 0 }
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

          return h.div.class("overview-grid").attr("aria-busy", String(waiting)).children(
            h.div.class("overview-main").children(
              h.section.class("hero").children(
                h.p.class("hero-label").children("Captured volume · last 30 days"),
                h.div.class("hero-value").children(
                  h.span.class("hero-currency").children(primary.currency),
                  h.span.class("hero-number").children(
                    whole,
                    fraction === undefined ? undefined : h.span.class("fraction").children(`.${fraction}`)
                  )
                ),
                h.div.class("hero-meta").children(
                  deltaPercent === undefined
                    ? h.span.class("delta").children("New in this period")
                    : h.span.class("delta").children(
                        deltaPercent >= 0 ? ArrowUpIcon(h) : ArrowDownIcon(h),
                        `${deltaPercent >= 0 ? "+" : ""}${deltaPercent.toFixed(1)}% vs prior period`
                      ),
                  h.span.class("hero-note").children(
                    `${formatCount(overview.authorized)} of ${formatCount(overview.payments)} payments authorized · ${formatRate(overview.authorizationRate)}`
                  )
                ),
                h.div.class("hero-actions").children(
                  h.a.class("btn btn-dark").attr("href", AppRoute.print(paymentsRoute)).children(
                    LinkIcon(h),
                    "Create payment"
                  ),
                  h.a.class("btn btn-dark").attr("href", AppRoute.print(AppRoute.Refunds())).children(
                    RefundsIcon(h),
                    "Refund"
                  ),
                  h.a.class("btn btn-dark").attr("href", `${AppRoute.print(AppRoute.Connectors())}#add-provider`).children(
                    ProvidersIcon(h),
                    "Add provider"
                  ),
                  h.a.class("btn btn-dark").attr("href", AppRoute.print(AppRoute.Routing())).children(
                    RoutingIcon(h),
                    "Edit routing"
                  )
                )
              ),
              h.div.class("currency-row").children(
                currencies.map((row) =>
                  h.div.key(row.currency).class("currency-card").children(
                    h.div.class("currency-head").children(
                      h.span.class("flag").attr("aria-hidden", "true").children(flagOf(row.currency)),
                      h.span.class("currency-code").children(row.currency)
                    ),
                    h.p
                      .class("currency-amount", row.volume === undefined && "zero")
                      .children(
                        row.volume === undefined ? "0" : formatAmount(row.volume, row.currency)
                      ),
                    h.p.class("currency-count").children(
                      `${formatCount(row.count)} ${row.count === 1 ? "payment" : "payments"}`
                    )
                  )
                ),
                h.a
                  .class("currency-add")
                  .attr("href", `${AppRoute.print(AppRoute.Connectors())}#add-provider`)
                  .children(PlusIcon(h), "Add currency")
              ),
              h.div.class("quick-grid").children(
                h.a.class("quick-tile").attr("href", AppRoute.print(paymentsRoute)).children(
                  h.span.class("quick-icon").children(LinkIcon(h)),
                  h.span.class("quick-title").children("Create payment link"),
                  h.span.class("quick-hint").children("Start a payment and share its checkout link.")
                ),
                h.a
                  .class("quick-tile")
                  .attr("href", `${AppRoute.print(AppRoute.Connectors())}#add-provider`)
                  .children(
                    h.span.class("quick-icon").children(ProvidersIcon(h)),
                    h.span.class("quick-title").children("Add provider account"),
                    h.span.class("quick-hint").children("Connect another provider to widen routing.")
                  ),
                h.a
                  .class("quick-tile")
                  .attr("href", `${AppRoute.print(AppRoute.Routing())}#simulator`)
                  .children(
                    h.span.class("quick-icon").children(SimulateIcon(h)),
                    h.span.class("quick-title").children("Simulate routing"),
                    h.span.class("quick-hint").children("See where a payment lands before you ship a rule.")
                  ),
                h.a
                  .class("quick-tile")
                  .attr("href", `${AppRoute.print(AppRoute.Webhooks())}#replay`)
                  .children(
                    h.span.class("quick-icon").children(ReplayIcon(h)),
                    h.span.class("quick-title").children("Replay webhook"),
                    h.span.class("quick-hint").children("Send a delivery again from its id.")
                  )
              ),
              h.section.class("sheet").children(
                h.header.class("card-head").children(
                  h.div.class("card-head-copy").children(
                    h.h2.class("card-title").children("Recent payments"),
                    h.p.class("card-hint").children("Newest first, with the provider account that answered.")
                  ),
                  LinkMore(h, { href: AppRoute.print(paymentsRoute), label: "View all" })
                ),
                recent.length === 0
                  ? h.div.class("card-body").children(
                      EmptyBlock(h, "No payments yet", "Create a payment with the API and it appears here.")
                    )
                  : h.table.class("payments-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Payment"),
                          h.th.children("Provider"),
                          h.th.class("num").children("Amount"),
                          h.th.children("Status")
                        )
                      ),
                      h.tbody.children(
                        recent.map((payment) =>
                          h.tr.key(payment.id).children(
                            h.td.class("cell-main").children(
                              h.div.class("payment-cell").children(
                                h.span.class("method-icon").children(methodIcon(h, payment.paymentMethod)),
                                h.div.class("payment-copy").children(
                                  h.a
                                    .class("payment-desc")
                                    .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: payment.id } })))
                                    .children(payment.description ?? "Payment"),
                                  h.span.class("payment-meta").children(
                                    `${shortId(payment.id)} · ${formatDay(payment.createdAt)}`
                                  )
                                )
                              )
                            ),
                            h.td.class("cell-provider").children(
                              h.span.class("hint").children(providerOf(payment, labelOf))
                            ),
                            h.td.class("num cell-amount").children(formatMoney(payment.amount)),
                            h.td.class("cell-status").children(
                              Badge(h, payment.state.replaceAll("_", " "), paymentTone[payment.state])
                            )
                          )
                        )
                      )
                    )
              )
            ),
            h.aside.class("rail").children(
              h.section.class("rail-card").children(
                h.div.class("rail-head").children(
                  h.h2.class("rail-title").children("Provider health"),
                  LinkMore(h, { href: AppRoute.print(AppRoute.Connectors()), label: "View all" })
                ),
                providers.length === 0
                  ? EmptyBlock(h, "No provider accounts", "Add one to start routing payments.")
                  : providers.map((provider) => {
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
                          h.span.class("provider-rate").children(
                            rate === undefined ? "—" : formatRate(rate)
                          )
                        ),
                        h.div.class("meter").children(
                          h.div
                            .class("meter-fill", breakerOpen && "low")
                            .style({ width: `${Math.max(3, Math.round((rate ?? 0) * 100))}%` })
                        ),
                        h.div.class("provider-foot").children(
                          h.span.children(`${formatCount(row?.payments ?? 0)} payments`),
                          h.span.class("breaker", breakerOpen && "open").children(
                            h.span.class("dot"),
                            provider.status === "disabled"
                              ? "Disabled"
                              : breakerOpen
                                ? "Breaker open"
                                : "Healthy"
                          )
                        )
                      )
                    })
              ),
              h.section.class("rail-card").children(
                h.div.class("rail-head").children(h.h2.class("rail-title").children("Needs attention")),
                h.div.class("attention-list").children(
                  declineCount === 0
                    ? h.div.class("attention-item").children(
                        h.span.class("attention-icon ok").children(CheckIcon(h)),
                        h.div.class("attention-copy").children(
                          h.p.class("attention-title").children("No decline spike"),
                          h.p.class("attention-hint").children("Declines are within the usual band this period.")
                        )
                      )
                    : h.div.class("attention-item").children(
                        h.span.class("attention-icon").children(AlertIcon(h)),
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
                          h.span.class("attention-icon danger").children(AlertIcon(h)),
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
                        h.span.class("attention-icon danger").children(AlertIcon(h)),
                        h.div.class("attention-copy").children(
                          h.p.class("attention-title").children("Webhook endpoint disabled"),
                          h.p.class("attention-hint").children(
                            `${disabledEndpoint.description ?? disabledEndpoint.url} is not receiving events.`
                          )
                        )
                      )
                )
              ),
              h.section.class("help-card").children(
                HelpIcon(h),
                h.p.class("help-title").children("Need a hand?"),
                h.p.class("help-hint").children(
                  "Every error code has its own next step, from a decline to a provider timeout."
                ),
                h.a.class("help-link").attr("href", AppRoute.print(AppRoute.Errors())).children(
                  "Open the error guide",
                  ArrowUpRightIcon(h)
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
