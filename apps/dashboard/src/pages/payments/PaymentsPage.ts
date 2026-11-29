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
import {
  Amount,
  Button,
  DateRangePicker,
  EmptyState,
  Icon,
  IdChip,
  PageHead,
  RelativeTime,
  Section,
  SelectField
} from "@zepay/ui"
import type { IconName } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PaymentStatus } from "#components/PaymentStatus"
import { formatAmount, formatCount, shortRef } from "#domain/money"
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

const methodIcon = (tag: string | undefined): IconName => {
  switch (tag) {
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

export const PaymentsPageMessage = UiSchema.TaggedEnum({
  PickedStatus: { value: Schema.String },
  PickedCurrency: { value: Schema.String },
  PickedConnector: { value: Schema.String },
  PickedCreatedRange: { from: Schema.String, to: Schema.String },
  ToggledFilters: {},
  ClickedNextPage: {}
})

const statusItems = [
  { value: "", label: "Any status" },
  ...paymentStates.map((state) => ({ value: state, label: state.replaceAll("_", " ") }))
]

const currencyItems = [
  { value: "", label: "Any currency" },
  ...currencyCodes.map((currency) => ({ value: currency, label: currency }))
]

export const PaymentsPageNoDeps = Html.component({
  name: "PaymentsPage",
  props: Schema.Struct({ route: PaymentsRoute }),
  model: Schema.Struct({ filtersOpen: Schema.Boolean }),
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
  init: () => ({ filtersOpen: false }),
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
      PickedCreatedRange: ({ from, to }) =>
        $.run(
          patch($.props.route, {
            from: isoDate(from),
            to: isoDate(to),
            cursor: undefined
          })
        ),
      ToggledFilters: () => $.evolve({ filtersOpen: (open) => !open }),
      ClickedNextPage: () => {
        const result = $.queries.payments
        const next = AsyncResult.isSuccess(result) ? result.value.nextCursor : undefined
        return next === undefined ? $.model : $.run(patch($.props.route, { cursor: next }))
      }
    }),
  head: () => [Head.title("Payments")],
  view: (h, model) => {
    const search = h.props.route.search
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: ConnectorAccountId): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortRef(id)}`

    const hasFilters =
      search.state !== undefined ||
      search.currency !== undefined ||
      search.connectorAccountId !== undefined ||
      search.from !== undefined ||
      search.to !== undefined

    const activeFilters = [
      search.state,
      search.currency,
      search.connectorAccountId,
      search.from,
      search.to
    ].filter((value) => value !== undefined).length

    const toolbar = h.div.class("filter-bar").children(
      h.button
        .class("ds-btn ds-btn-sm filters-toggle")
        .attr("type", "button")
        .attr("aria-expanded", String(model.filtersOpen))
        .attr("aria-controls", "payment-filters")
        .on("click", PaymentsPageMessage.ToggledFilters())
        .children(
          Icon(h, { name: "filter", size: 16 }),
          "Filters",
          activeFilters === 0 ? undefined : h.span.class("filter-count").children(String(activeFilters))
        ),
      h.div
        .class("ds-toolbar", model.filtersOpen && "is-open")
        .attr("id", "payment-filters")
        .attr("aria-label", "Payment filters")
        .children(
      SelectField(h, {
        key: "status",
        props: {
          name: "payments-status",
          label: "Status",
          value: search.state ?? "",
          placeholder: "Any status",
          hint: "",
          invalid: "",
          compact: true,
          disabled: false,
          hideLabel: true,
          items: statusItems
        },
        onEmit: ({ value }) => PaymentsPageMessage.PickedStatus({ value })
      }),
      SelectField(h, {
        key: "currency",
        props: {
          name: "payments-currency",
          label: "Currency",
          value: search.currency ?? "",
          placeholder: "Any currency",
          hint: "",
          invalid: "",
          compact: true,
          disabled: false,
          hideLabel: true,
          items: currencyItems
        },
        onEmit: ({ value }) => PaymentsPageMessage.PickedCurrency({ value })
      }),
      SelectField(h, {
        key: "provider",
        props: {
          name: "payments-provider",
          label: "Provider",
          value: search.connectorAccountId ?? "",
          placeholder: "Any provider",
          hint: "",
          invalid: "",
          compact: true,
          disabled: false,
          hideLabel: true,
          items: [
            { value: "", label: "Any provider" },
            ...accounts.map((account) => ({
              value: account.id,
              label: account.label ?? shortRef(account.id)
            }))
          ]
        },
        onEmit: ({ value }) => PaymentsPageMessage.PickedConnector({ value })
      }),
      DateRangePicker(h, {
        key: "created",
        props: {
          label: "Created",
          from: search.from?.slice(0, 10) ?? "",
          to: search.to?.slice(0, 10) ?? "",
          hint: "",
          compact: true,
          hideLabel: true
        },
        onEmit: ({ from, to }) => PaymentsPageMessage.PickedCreatedRange({ from, to })
      }),
        h.span.class("ds-toolbar-spacer"),
        hasFilters
          ? h.a
              .class("ds-btn ds-btn-sm ds-btn-ghost")
              .attr("href", AppRoute.print(paymentsRoute))
              .children(Icon(h, { name: "close", size: 16 }), "Reset")
          : undefined
      )
    )

    return h.div.class("page").children(
      PageHead(h, {
        title: "Payments",
        subtitle: "Newest first. Filters live in the URL, so a refresh keeps them."
      }),
      toolbar,
      AsyncResult.matchWithError(h.queries.payments, {
        onInitial: () => LoadingBlock(h, "Loading payments…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page, waiting }) => {
          const currency = search.currency
          const needle = (search.q ?? "").trim().toLowerCase()
          const rows = page.data
            .filter((payment) => currency === undefined || payment.amount.currency === currency)
            .filter((payment) => {
              if (needle === "") {
                return true
              }
              return (
                payment.id.toLowerCase().includes(needle) ||
                (payment.description ?? "").toLowerCase().includes(needle) ||
                formatAmount(payment.amount.amount, payment.amount.currency).includes(needle)
              )
            })
          return Section(h, {
            title: `${formatCount(rows.length)} on this page`,
            subtitle: needle === "" ? "Server filters, cursor paging" : `Search “${needle}” narrows loaded rows`,
            flush: true,
            actions: h.span.class("ds-inline-meta").attr("aria-busy", String(waiting)).children(
              waiting ? "Updating…" : "Live"
            ),
            children:
              rows.length === 0
                ? EmptyState(h, {
                    title: "No payments match these filters",
                    hint: "Widen the dates, clear the status, or reset the filters.",
                    icon: "payments",
                    action: hasFilters
                      ? h.a.class("ds-btn ds-btn-sm").attr("href", AppRoute.print(paymentsRoute)).children("Reset filters")
                      : undefined
                  })
                : h.div.children(
                    h.table.class("ds-table", "payments-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Payment"),
                          h.th.class("cell-provider").children("Provider"),
                          h.th.children("Status"),
                          h.th.class("num").children("Amount")
                        )
                      ),
                      h.tbody.children(
                        rows.map((payment) => {
                          const attempt = payment.attempts.at(-1)
                          return h.tr.key(payment.id).children(
                            h.td.children(
                              h.div.class("ds-cell-main").children(
                                h.span.class("ds-method-icon").children(
                                  Icon(h, { name: methodIcon(payment.paymentMethod?._tag), size: 16 })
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
                                      props: {
                                        value: payment.id,
                                        href: AppRoute.print(AppRoute.Payment({ params: { id: payment.id } }))
                                      }
                                    }),
                                    RelativeTime(h, payment.createdAt)
                                  )
                                )
                              )
                            ),
                            h.td.class("cell-provider").children(
                              h.span.class("ds-inline-meta").children(
                                attempt === undefined ? "Not routed" : labelOf(attempt.connectorAccountId)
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
                    ),
                    h.div.class("ds-table-foot").children(
                      h.span.children(page.hasMore ? "More payments available." : "End of the list."),
                      Button(h, {
                        label: "Next page",
                        size: "sm",
                        icon: "arrowRight",
                        disabled: !page.hasMore
                      }).on("click", PaymentsPageMessage.ClickedNextPage())
                    )
                  )
          })
        }
      })
    )
  }
})

export const PaymentsPage = PaymentsPageNoDeps.pipe(
  Component.provide([ListPayments.layer, ListConnectors.layer])
)
