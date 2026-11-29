import {
  ConnectorAccountId,
  CurrencyCode,
  Timestamp,
  currencyCodes
} from "@zepay/domain"
import type { PaymentIntent } from "@zepay/domain"
import type { PaymentCounts, PaymentStatusGroup } from "@zepay/api-spec"
import { Command, Component, Head, Mount, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Queue, Schema, Stream } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Amount,
  Button,
  DateRangePicker,
  EmptyState,
  Icon,
  IdChip,
  RelativeTime,
  Skeleton,
  TabBar,
  SelectField
} from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import { DefectBlock, FailureBlock } from "#components/FailureBlock"
import { PaymentMethodIcon } from "#components/PaymentMethodIcon"
import { PaymentStatus } from "#components/PaymentStatus"
import { formatAmount, shortRef } from "#domain/money"
import { ListConnectors } from "#queries/connectors"
import { GetPaymentCounts, PagePayments } from "#queries/payments"
import { AppRoute, PaymentsRoute, paymentsRoute } from "../../routes.ts"
import type { PaymentsRouteValue } from "../../routes.ts"

const pageSize = 10

type TabValue = "" | PaymentStatusGroup

const decodeGroup = Schema.decodeUnknownOption(
  Schema.Literals(["succeeded", "declined", "failed", "needs_action", "canceled"])
)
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

// The sentinel sits under the last row. It asks for the next page as soon as
// it comes within a screen of the viewport, so the list grows while scrolling.
export const ReachedEnd = Mount.makeStream(
  "ReachedEnd",
  {},
  (node: HTMLElement) =>
    Stream.callback<null>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof IntersectionObserver === "undefined") {
            return undefined
          }
          const observer = new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => entry.isIntersecting)) {
                Queue.offerUnsafe(queue, null)
              }
            },
            { rootMargin: "240px 0px" }
          )
          observer.observe(node)
          return observer
        }),
        (observer) => Effect.sync(() => observer?.disconnect())
      )
    )
)

export const PaymentsPageMessage = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String },
  PickedCurrency: { value: Schema.String },
  PickedConnector: { value: Schema.String },
  PickedCreatedRange: { from: Schema.String, to: Schema.String },
  ToggledFilters: {},
  ReachedListEnd: {},
  RetriedLoad: {}
})

const currencyItems = [
  { value: "", label: "Any currency" },
  ...currencyCodes.map((currency) => ({ value: currency, label: currency }))
]

const tabOf = (
  counts: PaymentCounts | undefined,
  active: TabValue
): ReadonlyArray<TabItem<TabValue>> => {
  const withCount = (value: TabValue, label: string, count: number): TabItem<TabValue> =>
    counts === undefined ? { value, label } : { value, label, count }
  const items: ReadonlyArray<TabItem<TabValue> & { readonly count?: number }> = [
    { value: "", label: "All" },
    withCount("succeeded", "Succeeded", counts?.succeeded ?? 0),
    withCount("declined", "Declined", counts?.declined ?? 0),
    withCount("failed", "Failed", counts?.failed ?? 0),
    withCount("needs_action", "Needs action", counts?.needsAction ?? 0),
    withCount("canceled", "Canceled", counts?.canceled ?? 0)
  ]
  return items.filter(
    (tab) => tab.value === "" || tab.value === active || counts === undefined || (tab.count ?? 0) > 0
  )
}

const SkeletonRows = <M>(h: Html.H<M>, rows: number) =>
  Array.from({ length: rows }, (_, index) =>
    h.tr.key(`skeleton-${index}`).class("ds-skeleton-row").attr("aria-hidden", "true").children(
      h.td.children(
        h.div.class("ds-cell-main").children(
          Skeleton(h, { width: "32px", height: "32px" }),
          h.div.class("ds-cell-stack").children(
            Skeleton(h, { width: `${120 + (index % 3) * 24}px`, height: "10px" }),
            Skeleton(h, { width: "110px", height: "9px" })
          )
        )
      ),
      h.td.class("cell-provider").children(Skeleton(h, { width: "90px", height: "9px" })),
      h.td.class("cell-status").children(Skeleton(h, { width: "64px", height: "18px" })),
      h.td.class("num cell-amount").children(Skeleton(h, { width: "72px", height: "10px" }))
    )
  )

export const PaymentsPageNoDeps = Html.component({
  name: "PaymentsPage",
  props: Schema.Struct({ route: PaymentsRoute }),
  model: Schema.Struct({ filtersOpen: Schema.Boolean }),
  message: PaymentsPageMessage,
  queries: {
    payments: {
      query: PagePayments,
      args: ({ props }) => {
        const { connectorAccountId, currency, from, group, to } = props.route.search
        const createdAfter = from === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(from))
        const createdBefore = to === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(to))
        return {
          limit: pageSize,
          ...(group === undefined ? undefined : { group }),
          ...(currency === undefined ? undefined : { currency }),
          ...(connectorAccountId === undefined ? undefined : { connectorAccountId }),
          ...(createdAfter === undefined ? undefined : { createdAfter }),
          ...(createdBefore === undefined ? undefined : { createdBefore })
        }
      },
      dropPrevious: true
    },
    counts: {
      query: GetPaymentCounts,
      args: ({ props }) => {
        const { connectorAccountId, currency, from, to } = props.route.search
        const createdAfter = from === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(from))
        const createdBefore = to === undefined ? undefined : Option.getOrUndefined(decodeTimestamp(to))
        return {
          ...(currency === undefined ? undefined : { currency }),
          ...(connectorAccountId === undefined ? undefined : { connectorAccountId }),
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
      PickedTab: ({ value }) =>
        $.run(
          patch($.props.route, {
            group: Option.getOrUndefined(decodeGroup(value))
          })
        ),
      PickedCurrency: ({ value }) =>
        $.run(
          patch($.props.route, {
            currency: value === "" ? undefined : Option.getOrUndefined(decodeCurrency(value))
          })
        ),
      PickedConnector: ({ value }) =>
        $.run(
          patch($.props.route, {
            connectorAccountId: value === "" ? undefined : Option.getOrUndefined(decodeAccount(value))
          })
        ),
      PickedCreatedRange: ({ from, to }) =>
        $.run(
          patch($.props.route, {
            from: isoDate(from),
            to: isoDate(to)
          })
        ),
      ToggledFilters: () => $.evolve({ filtersOpen: (open) => !open }),
      ReachedListEnd: () => {
        const result = $.queries.payments
        return AsyncResult.isSuccess(result) && result.value.more._tag === "Available"
          ? $.loadMore("payments")
          : $.model
      },
      RetriedLoad: () => $.loadMore("payments")
    }),
  head: () => [Head.title("Payments")],
  view: (h, model) => {
    const search = h.props.route.search
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: ConnectorAccountId): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortRef(id)}`

    const counts = AsyncResult.isSuccess(h.queries.counts) ? h.queries.counts.value : undefined
    const activeTab: TabValue = search.group ?? ""
    const activeFilterCount =
      (search.currency === undefined ? 0 : 1) +
      (search.connectorAccountId === undefined ? 0 : 1) +
      (search.from === undefined ? 0 : 1) +
      (search.to === undefined ? 0 : 1)

    const filterControls = h.div
      .class("list-bar-filters", model.filtersOpen && "is-open")
      .attr("id", "payment-filters")
      .children(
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
        search.currency !== undefined || search.connectorAccountId !== undefined || search.from !== undefined || search.to !== undefined
          ? h.a
              .class("ds-btn ds-btn-sm ds-btn-ghost")
              .attr("href", AppRoute.print(paymentsRoute))
              .children(Icon(h, { name: "close", size: 16 }), "Reset")
          : undefined
      )

    const bar = h.div.class("list-bar").children(
      TabBar(h, {
        label: "Payment status",
        value: activeTab,
        items: tabOf(counts, activeTab),
        onPick: (value) => PaymentsPageMessage.PickedTab({ value }),
        keepInView: true
      }),
      filterControls,
      h.button
        .class("ds-btn ds-btn-sm ds-btn-ghost ds-btn-icon list-filter-toggle")
        .attr("type", "button")
        .attr("aria-label", "Filters")
        .attr("data-tip", "Filters")
        .attr("aria-expanded", String(model.filtersOpen))
        .attr("aria-controls", "payment-filters")
        .on("click", PaymentsPageMessage.ToggledFilters())
        .children(
          Icon(h, { name: "filter", size: 16 }),
          activeFilterCount > 0
            ? h.span.class("list-filter-count").children(String(activeFilterCount))
            : undefined
        )
    )

    const table = (rows: ReadonlyArray<PaymentIntent>, loading: boolean) =>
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
                  PaymentMethodIcon(h, payment),
                  h.div.class("ds-cell-stack").children(
                    h.span.class("ds-cell-title").children(
                      h.a
                        .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: payment.id } })))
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
          }),
          loading ? SkeletonRows(h, 3) : undefined
        )
      )

    const empty = (withFilters: boolean) =>
      EmptyState(h, {
        title: withFilters ? "No payments match these filters" : "No payments yet",
        hint: withFilters
          ? "Try another status, a wider date range, or reset the filters."
          : "Payments appear here as soon as you take one.",
        icon: "payments",
        action: withFilters
          ? h.a.class("ds-btn ds-btn-sm").attr("href", AppRoute.print(paymentsRoute)).children("Reset filters")
          : undefined
      })

    const withFilters =
      search.group !== undefined ||
      search.currency !== undefined ||
      search.connectorAccountId !== undefined ||
      search.from !== undefined ||
      search.to !== undefined

    return h.div.class("page").children(
      h.section.class("ds-card", "list-card").children(
        bar,
        h.div.class("ds-table-scroll").children(
          AsyncResult.matchWithError(h.queries.payments, {
            onInitial: () => table([], true),
            onError: (error) => FailureBlock(h, error),
            onDefect: (defect) => DefectBlock(h, defect),
            onSuccess: ({ value }) => {
              const needle = (search.q ?? "").trim().toLowerCase()
              const rows = needle === ""
                ? value.items
                : value.items.filter(
                    (payment) =>
                      payment.id.toLowerCase().includes(needle) ||
                      (payment.description ?? "").toLowerCase().includes(needle) ||
                      formatAmount(payment.amount.amount, payment.amount.currency)
                        .toLowerCase()
                        .includes(needle)
                  )
              if (value.pages.length === 1 && rows.length === 0 && value.more._tag === "End") {
                return empty(withFilters)
              }
              return table(rows, value.more._tag === "Loading")
            }
          })
        ),
        AsyncResult.matchWithError(h.queries.payments, {
          onInitial: () => undefined,
          onError: () => undefined,
          onDefect: () => undefined,
          onSuccess: ({ value }) => {
            switch (value.more._tag) {
              case "Available":
                return h.div
                  .class("list-sentinel")
                  .attr("aria-hidden", "true")
                  .onMount(
                    ReachedEnd({}).pipe(Mount.map(() => PaymentsPageMessage.ReachedListEnd()))
                  )
              case "Loading":
                return h.div.class("list-end").attr("aria-busy", "true").children("Loading more payments…")
              case "End":
                return h.div.class("list-end").children("That's everything.")
              case "Failed":
                return h.div.class("list-end", "is-error").children(
                  h.span.children("The next page did not load."),
                  Button(h, { label: "Retry", size: "sm", variant: "ghost" }).on(
                    "click",
                    PaymentsPageMessage.RetriedLoad()
                  )
                )
            }
          }
        })
      )
    )
  }
})

export const PaymentsPage = PaymentsPageNoDeps.pipe(
  Component.provide([PagePayments.layer, GetPaymentCounts.layer, ListConnectors.layer])
)
