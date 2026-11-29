import {
  ConnectorAccountId,
  CurrencyCode,
  PaymentState,
  Timestamp,
  currencyCodes,
  paymentStates
} from "@zepay/domain"
import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PageHead, Sheet } from "#components/Sheet"
import { formatCount, formatMoney, formatMoment, shortId } from "#domain/money"
import { paymentTone } from "#domain/tone"
import { ListConnectors } from "#queries/connectors"
import { ListPayments } from "#queries/payments"
import { AppRoute, PaymentsRoute, paymentsRoute } from "../../routes.ts"
import type { PaymentsRouteValue } from "../../routes.ts"

const pageSize = 10

const decodeState = Schema.decodeUnknownOption(PaymentState)
const decodeAccount = Schema.decodeUnknownOption(ConnectorAccountId)
const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)
const decodeTimestamp = Schema.decodeUnknownOption(Timestamp)

type PaymentsSearchPatch = {
  readonly [K in keyof PaymentsRouteValue["search"]]?: PaymentsRouteValue["search"][K] | undefined
}

const patch = (route: PaymentsRouteValue, search: PaymentsSearchPatch) =>
  Router.patchSearch(AppRoute, route, search).pipe(Command.asNoop)

const isoDate = (value: string): string | undefined => {
  if (value === "") {
    return undefined
  }
  const parsed = Date.parse(`${value}T00:00:00.000Z`)
  return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString()
}

export const PaymentsPageMessage = UiSchema.TaggedEnum({
  PickedStatus: { value: Schema.String },
  PickedCurrency: { value: Schema.String },
  PickedConnector: { value: Schema.String },
  UpdatedFrom: { value: Schema.String },
  UpdatedTo: { value: Schema.String },
  ClickedNextPage: {}
})

export const PaymentsPageNoDeps = Html.component({
  name: "PaymentsPage",
  props: Schema.Struct({ route: PaymentsRoute }),
  model: Schema.Struct({}),
  message: PaymentsPageMessage,
  queries: {
    payments: {
      query: ListPayments,
      args: ({ props }) => {
        const { connectorAccountId, cursor, from, state, to } = props.route.search
        const createdAfter = from === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(from))
        const createdBefore = to === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(to))
        return {
          limit: pageSize,
          ...(state === undefined ? undefined : { state }),
          ...(connectorAccountId === undefined ? undefined : { connectorAccountId }),
          ...(cursor === undefined ? undefined : { cursor }),
          ...(createdAfter === undefined ? undefined : { createdAfter }),
          ...(createdBefore === undefined ? undefined : { createdBefore })
        }
      }
    },
    connectors: { query: ListConnectors, args: () => ({}) }
  }
}).make({
  init: () => ({}),
  update: ($, message) =>
    PaymentsPageMessage.match(message, {
      PickedStatus: ({ value }) =>
        $.run(
          patch($.props.route, {
            state: Option.getOrUndefined(decodeState(value)),
            cursor: undefined
          })
        ),
      PickedCurrency: ({ value }) =>
        $.run(
          patch($.props.route, {
            currency: value === "" ? undefined : Option.getOrUndefined(decodeCurrency(value)),
            cursor: undefined
          })
        ),
      PickedConnector: ({ value }) =>
        $.run(
          patch($.props.route, {
            connectorAccountId: value === "" ? undefined : Option.getOrUndefined(decodeAccount(value)),
            cursor: undefined
          })
        ),
      UpdatedFrom: ({ value }) => $.run(patch($.props.route, { from: isoDate(value), cursor: undefined })),
      UpdatedTo: ({ value }) => $.run(patch($.props.route, { to: isoDate(value), cursor: undefined })),
      ClickedNextPage: () => {
        const result = $.queries.payments
        const next = AsyncResult.isSuccess(result) ? result.value.nextCursor : undefined
        return next === undefined ? $.model : $.run(patch($.props.route, { cursor: next }))
      }
    }),
  head: () => [Head.title("Payments")],
  view: (h) => {
    const search = h.props.route.search
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: ConnectorAccountId): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortId(id)}`

    const filterBar = h.div.class("filters").attr("aria-label", "Payment filters").children(
      h.label.class("filter").children(
        h.span.children("Status"),
        h.select
          .attr("aria-label", "Status filter")
          .value(search.state ?? "")
          .on("change", ({ value }) => PaymentsPageMessage.PickedStatus({ value }))
          .children(
            h.option.attr("value", "").children("Any status"),
            paymentStates.map((state) =>
              h.option.key(state).attr("value", state).children(state.replaceAll("_", " "))
            )
          )
      ),
      h.label.class("filter").children(
        h.span.children("Currency"),
        h.select
          .attr("aria-label", "Currency filter")
          .value(search.currency ?? "")
          .on("change", ({ value }) => PaymentsPageMessage.PickedCurrency({ value }))
          .children(
            h.option.attr("value", "").children("Any currency"),
            currencyCodes.map((currency) =>
              h.option.key(currency).attr("value", currency).children(currency)
            )
          )
      ),
      h.label.class("filter").children(
        h.span.children("Connector"),
        h.select
          .attr("aria-label", "Connector filter")
          .value(search.connectorAccountId ?? "")
          .on("change", ({ value }) => PaymentsPageMessage.PickedConnector({ value }))
          .children(
            h.option.attr("value", "").children("Any connector"),
            accounts.map((account) =>
              h.option.key(account.id).attr("value", account.id).children(account.label ?? shortId(account.id))
            )
          )
      ),
      h.label.class("filter").children(
        h.span.children("Created from"),
        h.input
          .attr("type", "date")
          .attr("aria-label", "Created from")
          .value(search.from === undefined ? "" : search.from.slice(0, 10))
          .on("change", ({ value }) => PaymentsPageMessage.UpdatedFrom({ value }))
      ),
      h.label.class("filter").children(
        h.span.children("Created to"),
        h.input
          .attr("type", "date")
          .attr("aria-label", "Created to")
          .value(search.to === undefined ? "" : search.to.slice(0, 10))
          .on("change", ({ value }) => PaymentsPageMessage.UpdatedTo({ value }))
      ),
      h.a.class("filter-reset").attr("href", AppRoute.print(paymentsRoute)).children("Reset")
    )

    return h.div.class("page").children(
      PageHead(h, {
        title: "Payments",
        hint: "Every payment the API recorded, newest first. Filters live in the URL, so a refresh keeps them."
      }),
      filterBar,
      AsyncResult.matchWithError(h.queries.payments, {
        onInitial: () => LoadingBlock(h, "Loading payments…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page, waiting }) => {
          const currency = search.currency
          const rows =
            currency === undefined ? page.data : page.data.filter((payment) => payment.amount.currency === currency)
          return h.div.class("stack").attr("aria-busy", String(waiting)).children(
            Sheet(h, {
              title: `${formatCount(rows.length)} on this page`,
              hint:
                currency === undefined
                  ? "The API pages by cursor. Status, connector and dates filter on the server."
                  : `Currency ${currency} narrows the rows already loaded: /v1/payments has no currency parameter.`,
              children: [
                rows.length === 0
                  ? EmptyBlock(
                      h,
                      "No payments match these filters",
                      "Widen the dates, clear the status, or reset the filters."
                    )
                  : h.table.class("table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Payment"),
                          h.th.class("col-created").children("Created"),
                          h.th.class("col-method").children("Method"),
                          h.th.class("col-connector").children("Connector"),
                          h.th.class("num").children("Amount"),
                          h.th.children("State")
                        )
                      ),
                      h.tbody.children(
                        rows.map((payment) =>
                          h.tr.key(payment.id).children(
                            h.td.class("cell-id").children(
                              h.a
                                .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: payment.id } })))
                                .children(shortId(payment.id))
                            ),
                            h.td.class("col-created").children(formatMoment(payment.createdAt)),
                            h.td.class("col-method").children(
                              payment.paymentMethod?._tag.replaceAll("_", " ") ?? "none"
                            ),
                            h.td.class("col-connector").children(
                              payment.attempts[0] === undefined
                                ? "not routed"
                                : labelOf(payment.attempts[0].connectorAccountId)
                            ),
                            h.td.class("num").children(formatMoney(payment.amount)),
                            h.td.children(Badge(h, payment.state.replaceAll("_", " "), paymentTone[payment.state]))
                          )
                        )
                      )
                    ),
                h.div.class("pager").children(
                  h.span.class("hint").children(page.hasMore ? "More payments available." : "End of the list."),
                  h.button
                    .attr("type", "button")
                    .disabled(!page.hasMore)
                    .on("click", PaymentsPageMessage.ClickedNextPage())
                    .children("Next page")
                )
              ]
            })
          )
        }
      })
    )
  }
})

export const PaymentsPage = PaymentsPageNoDeps.pipe(
  Component.provide([ListPayments.layer, ListConnectors.layer])
)
