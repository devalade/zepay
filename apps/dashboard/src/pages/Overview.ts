import { Component, Head } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { BarList } from "#components/BarList"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { Metric, PageHead, Sheet } from "#components/Sheet"
import { formatCount, formatMoney, formatMoment, formatRate, shortId } from "#domain/money"
import { ListConnectors } from "#queries/connectors"
import { GetOverview } from "#queries/analytics"
import { AppRoute, paymentsRoute } from "../routes.ts"

export const OverviewNoDeps = Html.component({
  name: "Overview",
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    overview: { query: GetOverview, args: () => ({}) },
    connectors: { query: ListConnectors, args: () => ({}) }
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
      PageHead(h, {
        title: "Overview",
        hint: "Authorization rate, volume, connector health and error classes for the current window."
      }),
      AsyncResult.matchWithError(h.queries.overview, {
        onInitial: () => LoadingBlock(h, "Loading the overview…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: overview, waiting }) =>
          h.div.class("stack").attr("aria-busy", String(waiting)).children(
            h.div.class("metrics").children(
              Metric(h, {
                label: "Authorization rate",
                value: formatRate(overview.authorizationRate),
                hint: `${formatCount(overview.authorized)} of ${formatCount(overview.payments)} payments`
              }),
              Metric(h, {
                label: "Payments",
                value: formatCount(overview.payments),
                hint: `${formatMoment(overview.window.from)} → ${formatMoment(overview.window.to)}`
              }),
              Metric(h, {
                label: "Volume authorized",
                value: overview.volume[0] === undefined ? "0" : formatMoney(overview.volume[0]),
                lines: overview.volume.slice(1).map((amount) => formatMoney(amount)),
                hint: "One line per currency, in minor units"
              })
            ),
            overview.payments === 0
              ? EmptyBlock(
                  h,
                  "No payments in this window",
                  "Create a payment with the API, then reload the console."
                )
              : undefined,
            h.div.class("columns").children(
              Sheet(h, {
                title: "Connector health",
                hint: "Payments routed and authorized per connector account.",
                children: [
                  overview.byConnector.length === 0
                    ? EmptyBlock(h, "No routed payments", "No attempt was recorded in this window.")
                    : h.table.class("table").children(
                        h.thead.children(
                          h.tr.children(
                            h.th.children("Connector"),
                            h.th.class("num").children("Payments"),
                            h.th.class("num").children("Auth rate")
                          )
                        ),
                        h.tbody.children(
                          overview.byConnector
                            .slice()
                            .sort((left, right) => right.payments - left.payments)
                            .map((row) =>
                              h.tr.key(row.connectorAccountId).children(
                                h.td.children(
                                  h.a
                                    .attr(
                                      "href",
                                      AppRoute.print(
                                        AppRoute.Payments({ search: { connectorAccountId: row.connectorAccountId } })
                                      )
                                    )
                                    .children(labelOf(row.connectorAccountId))
                                ),
                                h.td.class("num").children(formatCount(row.payments)),
                                h.td.class("num").children(formatRate(row.authorizationRate))
                              )
                            )
                        )
                      )
                ]
              }),
              Sheet(h, {
                title: "Errors by class",
                hint: "Public codes from failed attempts.",
                children: [
                  BarList(h, {
                    label: "Errors by class",
                    rows: overview.byErrorClass.map((entry, index) => ({
                      key: entry.code,
                      label: entry.code,
                      value: formatCount(entry.count),
                      share: entry.count / Math.max(1, overview.byErrorClass[0]?.count ?? 1),
                      note: index === 0 ? "most frequent" : undefined
                    })),
                    empty: EmptyBlock(h, "No connector errors", "Every attempt in this window was accepted.")
                  }),
                  h.p.class("footnote").children(
                    h.a.attr("href", AppRoute.print(AppRoute.Errors())).children("Open the error taxonomy"),
                    " to see the class, HTTP status and retryability of every code."
                  )
                ]
              })
            ),
            h.p.class("footnote").children(
              h.a.attr("href", AppRoute.print(paymentsRoute)).children("All payments"),
              " · a connector's row drills into its payments."
            )
          )
      })
    )
  }
})

export const Overview = OverviewNoDeps.pipe(Component.provide([GetOverview.layer, ListConnectors.layer]))
