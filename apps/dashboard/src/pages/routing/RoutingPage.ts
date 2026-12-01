import { CurrencyCode, toMinor } from "@zepay/domain"
import type { Money, PaymentMethod } from "@zepay/domain"
import type {
  AnalyticsOverview as AnalyticsOverviewSchema,
  ConnectorAccountPage as ConnectorAccountPageSchema,
  PaymentPage as PaymentPageSchema
} from "@zepay/api-spec"
import {
  PaymentMethodKind,
  RoutingConfig,
  RoutingOptimization,
  RoutingSimulation,
  RoutingSimulationRequest
} from "@zepay/api-spec"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Badge,
  BarList,
  Button,
  Checkbox,
  CountryItem,
  countLabel,
  CurrencyItem,
  Drawer,
  EmptyState,
  Icon,
  IconButton,
  MoneyField,
  Section,
  Segmented,
  SelectField
} from "@zepay/ui"
import type { Tone } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { ProviderBrand } from "#components/ProviderName"
import {
  formatCostPerApproval,
  formatCount,
  formatRate,
  formatShare
} from "#domain/money"
import { ConnectorsTag, RoutingTag } from "#domain/tags"
import { GetOverview } from "#queries/analytics"
import { ListConnectors } from "#queries/connectors"
import { ListPayments } from "#queries/payments"
import { GetRoutingConfig } from "#queries/routing"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import {
  accountsFor,
  countriesOf,
  currenciesOf,
  methodsOf,
  mostUsedOf,
  rankedRows,
  resolveSelection,
  routingAccountsOf,
  routingPairsOf
} from "./routing.ts"
import type {
  AnalyticsRow,
  ConnectorRow,
  PaymentChoice,
  RoutingAccount,
  RoutingSelection,
  RoutingWanted
} from "./routing.ts"

const slices = 10
const offeredPayments = 1000

const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)
const decodeMethod = Schema.decodeUnknownOption(PaymentMethodKind)
const decodeOptimization = Schema.decodeUnknownOption(RoutingOptimization)

const sum = (values: ReadonlyArray<number>): number =>
  values.reduce((total, value) => total + value, 0)

const optimizeLabel = (optimize: RoutingOptimization): string =>
  optimize === "balanced" ? "Balanced (approval and cost)" : "Approval"

const methodLabel = (method: PaymentMethodKind): string => {
  switch (method) {
    case "card":
      return "Card"
    case "mobile_money":
      return "Mobile money"
    case "bank_transfer":
      return "Bank transfer"
    case "wallet_redirect":
      return "Wallet"
  }
}

const methodIcon = (method: PaymentMethodKind): "card" | "mobile" | "bank" | "wallet" => {
  switch (method) {
    case "card":
      return "card"
    case "mobile_money":
      return "mobile"
    case "bank_transfer":
      return "bank"
    case "wallet_redirect":
      return "wallet"
  }
}

const methodKindOf = (method: PaymentMethod | undefined): PaymentMethodKind | undefined => {
  switch (method?._tag) {
    case "card":
      return "card"
    case "mobile_money":
      return "mobile_money"
    case "bank_transfer":
      return "bank_transfer"
    case "wallet_redirect":
      return "wallet_redirect"
    default:
      return undefined
  }
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" })

const countryLabel = (country: string): string => {
  const name = regionNames.of(country)
  return name === undefined || name === country ? country : `${name} (${country})`
}

export const RoutingPageMessage = UiSchema.TaggedEnum({
  OpenedOptimizeSheet: {},
  ClosedOptimizeSheet: {},
  SettledOptimizeSheet: {},
  UpdatedOptimize: { value: Schema.String },
  ClickedSaveOptimize: {},
  UpdatedAmount: { value: Schema.String },
  UpdatedCurrency: { value: Schema.String },
  UpdatedMethod: { value: Schema.String },
  UpdatedCountry: { value: Schema.String },
  ToggledChaos: { checked: Schema.Boolean },
  ClickedRunSimulation: {},
  CompletedRoutingSlice: { result: RoutingSimulation },
  FailedRoutingSlice: { failure: ZepayFailure },
  CompletedSaveRouting: { config: RoutingConfig },
  FailedSaveRouting: { failure: ZepayFailure }
})

export class SaveRoutingConfig extends Command.Service<SaveRoutingConfig>()("dashboard/SaveRoutingConfig", {
  args: { config: RoutingConfig },
  success: RoutingPageMessage,
  invalidates: () => [RoutingTag, ConnectorsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ config }) =>
        zepay.routing.put(config).pipe(
          Effect.match({
            onSuccess: (saved) => RoutingPageMessage.CompletedSaveRouting({ config: saved }),
            onFailure: (failure) => RoutingPageMessage.FailedSaveRouting({ failure })
          })
        )
    })
  )
}

export class RunRoutingSimulation extends Command.Service<RunRoutingSimulation>()(
  "dashboard/RunRoutingSimulation",
  {
    args: { request: RoutingSimulationRequest },
    success: RoutingPageMessage
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ request }) =>
        zepay.routing.simulate(request).pipe(
          Effect.match({
            onSuccess: (result) => RoutingPageMessage.CompletedRoutingSlice({ result }),
            onFailure: (failure) => RoutingPageMessage.FailedRoutingSlice({ failure })
          })
        )
    })
  )
}

const RunState = Schema.Struct({
  phase: Schema.Literals(["idle", "running", "done", "failed"]),
  index: Schema.Int,
  selections: Schema.Record(Schema.String, Schema.Int),
  total: Schema.Int,
  failure: Schema.NullOr(ZepayFailure)
})

type RunState = typeof RunState.Type

const emptyRunState: RunState = {
  phase: "idle",
  index: 0,
  selections: {},
  total: 0,
  failure: null
}

const RoutingPageModel = Schema.Struct({
  sheetOpen: Schema.Boolean,
  optimize: Schema.NullOr(RoutingOptimization),
  currency: Schema.NullOr(CurrencyCode),
  method: Schema.NullOr(PaymentMethodKind),
  country: Schema.NullOr(Schema.String),
  amount: Schema.String,
  chaos: Schema.Boolean,
  runState: RunState,
  notice: Schema.NullOr(Schema.String),
  saveFailure: Schema.NullOr(ZepayFailure)
})

type RoutingPageModel = typeof RoutingPageModel.Type

const requestOf = (
  selection: RoutingSelection,
  amountText: string
): RoutingSimulationRequest | undefined => {
  const minor = toMinor(amountText, selection.currency)
  if (Option.isNone(minor)) {
    return undefined
  }
  const amount: Money = { currency: selection.currency, amount: minor.value }
  return {
    amount,
    currency: selection.currency,
    method: selection.method,
    country: selection.country,
    sampleSize: offeredPayments
  }
}

const sliceRequest = (request: RoutingSimulationRequest): RoutingSimulationRequest => ({
  ...request,
  sampleSize: Math.max(1, Math.floor(request.sampleSize / slices))
})

const startRun = (): RunState => ({
  phase: "running",
  index: 0,
  selections: {},
  total: 0,
  failure: null
})

const accumulate = (run: RunState, result: RoutingSimulation): RunState => {
  const selections = { ...run.selections }
  for (const entry of result.results) {
    selections[entry.connectorAccountId] =
      (selections[entry.connectorAccountId] ?? 0) + entry.selections
  }
  const index = run.index + 1
  return {
    ...run,
    phase: index >= slices ? "done" : "running",
    index,
    selections,
    total: sum(Object.values(selections)),
    failure: null
  }
}

interface Share {
  readonly id: string
  readonly selections: number
  readonly share: number
}

const entriesOf = (
  selections: Record<string, number>,
  total: number
): ReadonlyArray<Share> =>
  Object.entries(selections)
    .map(([id, count]) => ({ id, selections: count, share: total === 0 ? 0 : count / total }))
    .sort((left, right) => right.selections - left.selections)

// The v1 simulate request has no outage or chaos field, so chaos is a
// projection over the server's own result.
const chaosProjection = (entries: ReadonlyArray<Share>) => {
  const down = entries.at(-1)
  if (down === undefined || entries.length < 2) {
    return { entries, down: undefined }
  }
  const survivors = entries.filter((entry) => entry.id !== down.id)
  const survivingSelections = sum(survivors.map((entry) => entry.selections))
  if (survivingSelections === 0) {
    return { entries, down: undefined }
  }
  return {
    down: down.id,
    entries: survivors.map((entry) => ({
      id: entry.id,
      selections: entry.selections,
      share: entry.selections / survivingSelections
    }))
  }
}

const projectedRate = (
  entries: ReadonlyArray<Share>,
  rates: ReadonlyMap<string, number>
): number | undefined => {
  let projected = 0
  let covered = 0
  for (const entry of entries) {
    const rate = rates.get(entry.id)
    if (rate !== undefined) {
      projected += entry.share * rate
      covered += entry.share
    }
  }
  return covered === 0 ? undefined : projected / covered
}

interface Resolution {
  readonly accounts: ReadonlyArray<RoutingAccount>
  readonly selection: RoutingSelection | undefined
}

interface QueryRows {
  readonly connectors: ReadonlyArray<ConnectorRow>
  readonly analytics: ReadonlyArray<AnalyticsRow>
  readonly payments: ReadonlyArray<PaymentChoice>
}

type ConnectorAccountPageBody = typeof ConnectorAccountPageSchema.Type
type AnalyticsOverviewBody = typeof AnalyticsOverviewSchema.Type
type PaymentPageBody = typeof PaymentPageSchema.Type

const queryRowsOf = (
  connectors: AsyncResult.AsyncResult<ConnectorAccountPageBody, ZepayFailure>,
  overview: AsyncResult.AsyncResult<AnalyticsOverviewBody, ZepayFailure>,
  payments: AsyncResult.AsyncResult<PaymentPageBody, ZepayFailure>
): QueryRows => ({
  connectors: AsyncResult.isSuccess(connectors) ? connectors.value.data : [],
  analytics: AsyncResult.isSuccess(overview) ? overview.value.byConnector : [],
  payments: AsyncResult.isSuccess(payments)
    ? payments.value.data.map((payment) => ({
        currency: payment.amount.currency,
        method: methodKindOf(payment.paymentMethod)
      }))
    : []
})

const resolutionOf = (
  connectors: ReadonlyArray<ConnectorRow>,
  analytics: ReadonlyArray<AnalyticsRow>,
  payments: ReadonlyArray<PaymentChoice>,
  wanted: RoutingWanted,
  mode: "test" | "live",
  merchantCountry: string
): Resolution => {
  const accounts = routingAccountsOf(connectors, analytics)
  const pairs = routingPairsOf(accounts)
  const selection = resolveSelection(accounts, pairs, wanted, mostUsedOf(payments), merchantCountry)
  return {
    accounts: selection === undefined ? [] : accountsFor(accounts, selection, mode),
    selection
  }
}

const resolutionFor = (
  rows: QueryRows,
  wanted: RoutingWanted,
  props: { readonly mode: "test" | "live"; readonly country: string }
): Resolution =>
  resolutionOf(rows.connectors, rows.analytics, rows.payments, wanted, props.mode, props.country)

const rowsOf = ($: {
  readonly queries: {
    readonly connectors: AsyncResult.AsyncResult<ConnectorAccountPageBody, ZepayFailure>
    readonly overview: AsyncResult.AsyncResult<AnalyticsOverviewBody, ZepayFailure>
    readonly payments: AsyncResult.AsyncResult<PaymentPageBody, ZepayFailure>
  }
}): QueryRows =>
  queryRowsOf($.queries.connectors, $.queries.overview, $.queries.payments)

const breakerBadge = <M>(h: Html.H<M>, account: RoutingAccount) => {
  const tone: Tone = !account.enabled ? "neutral" : account.breakerOpen ? "danger" : "ok"
  const label = !account.enabled ? "Off" : account.breakerOpen ? "Breaker open" : "Healthy"
  return Badge(h, label, tone)
}

export const RoutingPageNoDeps = Html.component({
  name: "RoutingPage",
  props: Schema.Struct({
    mode: Schema.Literals(["test", "live"]),
    country: Schema.String
  }),
  model: RoutingPageModel,
  message: RoutingPageMessage,
  queries: {
    routing: { query: GetRoutingConfig, args: () => ({}) },
    connectors: { query: ListConnectors, args: () => ({}) },
    overview: { query: GetOverview, args: () => ({}) },
    payments: {
      query: ListPayments,
      args: ({ queries }) =>
        AsyncResult.isSuccess(queries.overview)
          ? {
              createdAfter: queries.overview.value.window.from,
              createdBefore: queries.overview.value.window.to,
              limit: 100
            }
          : { limit: 100 }
    }
  }
}).make({
  init: () => ({
    sheetOpen: false,
    optimize: null,
    currency: null,
    method: null,
    country: null,
    amount: "250.00",
    chaos: false,
    runState: emptyRunState,
    notice: null,
    saveFailure: null
  }),
  update: ($, message) =>
    RoutingPageMessage.match(message, {
      OpenedOptimizeSheet: () => {
        const config = $.queries.routing
        const current = AsyncResult.isSuccess(config) ? config.value.optimize ?? "approval" : "approval"
        return $.evolve({ sheetOpen: true, optimize: current, notice: null })
      },
      ClosedOptimizeSheet: () => $.evolve({ sheetOpen: false, optimize: null }),
      SettledOptimizeSheet: () => $.model,
      UpdatedOptimize: ({ value }) => {
        const optimize = decodeOptimization(value)
        return Option.isNone(optimize) ? $.model : $.evolve({ optimize: optimize.value })
      },
      ClickedSaveOptimize: () => {
        const config = $.queries.routing
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "Routing is still loading." })
        }
        const optimize = $.model.optimize ?? config.value.optimize ?? "approval"
        return $.run(SaveRoutingConfig.make({ config: { ...config.value, optimize } }))
      },
      UpdatedAmount: ({ value }) => $.evolve({ amount: value }),
      UpdatedCurrency: ({ value }) => {
        const currency = decodeCurrency(value)
        if (Option.isNone(currency)) {
          return $.model
        }
        const resolution = resolutionFor(
          rowsOf($),
          { currency: currency.value, method: $.model.method, country: $.model.country },
          $.props
        )
        const selection = resolution.selection
        return selection === undefined
          ? $.model
          : $.evolve({
              currency: selection.currency,
              method: selection.method,
              country: selection.country,
              runState: emptyRunState,
              notice: null
            })
      },
      UpdatedMethod: ({ value }) => {
        const method = decodeMethod(value)
        if (Option.isNone(method)) {
          return $.model
        }
        const resolution = resolutionFor(
          rowsOf($),
          { currency: $.model.currency, method: method.value, country: $.model.country },
          $.props
        )
        const selection = resolution.selection
        return selection === undefined
          ? $.model
          : $.evolve({
              currency: selection.currency,
              method: selection.method,
              country: selection.country,
              runState: emptyRunState,
              notice: null
            })
      },
      UpdatedCountry: ({ value }) => {
        const resolution = resolutionFor(
          rowsOf($),
          { currency: $.model.currency, method: $.model.method, country: value },
          $.props
        )
        const selection = resolution.selection
        return selection === undefined
          ? $.model
          : $.evolve({
              country: selection.country,
              runState: emptyRunState,
              notice: null
            })
      },
      ToggledChaos: ({ checked }) => $.evolve({ chaos: checked }),
      ClickedRunSimulation: () => {
        const selection = resolutionFor(
          rowsOf($),
          { currency: $.model.currency, method: $.model.method, country: $.model.country },
          $.props
        ).selection
        if (selection === undefined) {
          return $.evolve({ notice: "Add a provider account to run the simulator." })
        }
        const request = requestOf(selection, $.model.amount)
        return request === undefined
          ? $.evolve({ notice: "That amount is not valid for this currency." })
          : $.evolve({ runState: startRun(), notice: null }).run(
              RunRoutingSimulation.make({ request: sliceRequest(request) })
            )
      },
      CompletedRoutingSlice: ({ result }) => {
        if ($.model.runState.phase !== "running") {
          return $.model
        }
        const runState = accumulate($.model.runState, result)
        const selection = resolutionFor(
          rowsOf($),
          { currency: $.model.currency, method: $.model.method, country: $.model.country },
          $.props
        ).selection
        const request =
          selection === undefined ? undefined : requestOf(selection, $.model.amount)
        return runState.phase === "running" && request !== undefined
          ? $.evolve({ runState }).run(RunRoutingSimulation.make({ request: sliceRequest(request) }))
          : $.evolve({ runState })
      },
      FailedRoutingSlice: ({ failure }) =>
        $.evolve({ runState: (runState) => ({ ...runState, phase: "failed", failure }) }),
      CompletedSaveRouting: ({ config }) =>
        $.evolve({
          notice: "Saved.",
          saveFailure: null,
          sheetOpen: false,
          optimize: config.optimize ?? "approval"
        }),
      FailedSaveRouting: ({ failure }) => $.evolve({ saveFailure: failure })
    }),
  head: () => [Head.title("Routing")],
  view: (h, model) => {
    const rows = queryRowsOf(h.queries.connectors, h.queries.overview, h.queries.payments)
    const connectors = rows.connectors
    const analytics = rows.analytics
    const resolution = resolutionFor(
      rows,
      { currency: model.currency, method: model.method, country: model.country },
      h.props
    )
    const allAccounts = routingAccountsOf(connectors, analytics)
    const pairs = routingPairsOf(allAccounts)
    const selection = resolution.selection
    const optimize =
      model.optimize ??
      (AsyncResult.isSuccess(h.queries.routing) ? h.queries.routing.value.optimize : undefined) ??
      "approval"
    const labelOf = (id: string): string =>
      connectors.find((candidate) => candidate.id === id)?.label ?? `Account ${id}`
    const rates = new Map<string, number>()
    for (const row of analytics) {
      rates.set(row.connectorAccountId, row.authorizationRate)
    }

    const currentEntries = entriesOf(model.runState.selections, model.runState.total)
    const shown = model.chaos ? chaosProjection(currentEntries) : { entries: currentEntries, down: undefined }
    const now = projectedRate(shown.entries, rates)

    const barsOf = (entries: ReadonlyArray<Share>, label: string) =>
      BarList(h, {
        label,
        rows: entries.map((entry) => ({
          key: entry.id,
          label: labelOf(entry.id),
          value: `${formatCount(entry.selections)} · ${formatShare(entry.share)}`,
          share: entry.share,
          ...(rates.has(entry.id) ? { note: `auth ${formatRate(rates.get(entry.id) ?? 0)}` } : undefined)
        })),
        empty: EmptyState(h, {
          title: "No run yet",
          hint: "Run the simulator to see where payments would land.",
          icon: "chart"
        })
      })

    const selectors =
      selection === undefined
        ? undefined
        : h.div.class("routing-selectors").children(
            SelectField(h, {
              key: "route-currency",
              props: {
                name: "route-currency",
                label: "Currency",
                value: selection.currency,
                placeholder: "Currency",
                hint: "",
                invalid: "",
                compact: false,
                disabled: false,
                hideLabel: false,
                items: currenciesOf(pairs, selection.method).map((currency) => CurrencyItem(currency))
              },
              onEmit: ({ value }) => RoutingPageMessage.UpdatedCurrency({ value })
            }),
            h.div.class("ds-field").children(
              h.span.class("ds-label").children("Method"),
              Segmented(h, {
                label: "Payment method",
                value: selection.method,
                segments: methodsOf(pairs, selection.currency).map((method) => ({
                  value: method,
                  label: methodLabel(method),
                  icon: methodIcon(method)
                })),
                onPick: (method) => RoutingPageMessage.UpdatedMethod({ value: method })
              })
            ),
            SelectField(h, {
              key: "route-country",
              props: {
                name: "route-country",
                label: "Country",
                value: selection.country,
                placeholder: "Country",
                hint: "",
                invalid: "",
                compact: false,
                disabled: false,
                hideLabel: false,
                items: countriesOf(allAccounts, {
                  currency: selection.currency,
                  method: selection.method
                }).map((country) => CountryItem(country, countryLabel(country)))
              },
              onEmit: ({ value }) => RoutingPageMessage.UpdatedCountry({ value })
            })
          )

    const ranked =
      selection === undefined ? [] : rankedRows(resolution.accounts, optimize)

    return h.div.class("page").children(
      model.notice === null ? undefined : h.p.class("ds-notice").attr("role", "status").children(model.notice),
      model.saveFailure === null ? undefined : FailureBlock(h, model.saveFailure),
      AsyncResult.matchWithError(h.queries.routing, {
        onInitial: () => LoadingBlock(h, "Loading the routing configuration…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: () => {
          return h.div.class("stack").children(
            Section(h, {
              title: "Optimize for",
              actions: IconButton(h, {
                icon: "settingsSliders",
                label: "Edit",
                tooltip: "Edit what routing optimizes for"
              }).on("click", RoutingPageMessage.OpenedOptimizeSheet()),
              children: h.div.class("ds-form").children(
                h.p.class("routing-optimize").children(optimizeLabel(optimize)),
                h.p.class("ds-inline-meta").children(
                  optimize === "balanced"
                    ? "Balanced ranks the eligible accounts by expected net, only among accounts within 5 points of the best approval estimate."
                    : "Approval ranks eligible accounts by their recent approval estimate and ignores fees."
                )
              )
            }),
            Section(h, {
              title: "Routing",
              subtitle:
                optimize === "balanced"
                  ? "Eligible accounts are ranked by recent approvals, then by cost inside the approval band."
                  : "Eligible accounts are ranked by recent approvals for similar payments.",
              flush: true,
              children:
                selection === undefined
                  ? EmptyState(h, {
                      title: "No accounts can take a payment",
                      hint: "Add a provider account to start routing.",
                      icon: "providers"
                    })
                  : h.div.children(
                      selectors,
                      ranked.length === 0
                        ? EmptyState(h, {
                            title: "No account takes this selection",
                            hint: "Pick another currency, method or country.",
                            icon: "providers"
                          })
                        : h.div.class("routing-list").children(
                            ranked.map(({ account, rank }) =>
                              h.div.key(account.id).class("routing-account", rank === undefined && "is-out").children(
                                h.span.class("routing-rank").children(rank === undefined ? "" : `${rank}.`),
                                h.span.class("routing-name").children(
                                  ProviderBrand(h, { connector: account.connector, name: account.name })
                                ),
                                h.span.class("routing-rate").children(
                                  account.rate === undefined ? "No approval data" : formatRate(account.rate)
                                ),
                                h.span.class("routing-cost").children(
                                  formatCostPerApproval(account.cost, selection.currency)
                                ),
                                breakerBadge(h, account)
                              )
                            )
                          ),
                      h.div.attr("id", "simulator").class("routing-sim").children(
                        h.div.class("ds-form").children(
                          h.div.class("ds-form-row").children(
                            MoneyField(h, {
                              name: "sim-amount",
                              label: "Amount",
                              currency: selection.currency,
                              value: model.amount,
                              onInput: (value) => RoutingPageMessage.UpdatedAmount({ value })
                            })
                          ),
                          h.div.class("ds-form-actions").children(
                            Checkbox(h, {
                              key: "sim-chaos",
                              props: {
                                label: "Chaos: take the least-selected account out",
                                checked: model.chaos,
                                name: "chaos",
                                disabled: false
                              },
                              onEmit: ({ checked }) => RoutingPageMessage.ToggledChaos({ checked })
                            }),
                            h.span.class("ds-toolbar-spacer"),
                            Button(h, {
                              label:
                                model.runState.phase === "running"
                                  ? `Running ${model.runState.index + 1} of ${slices}`
                                  : `Run ${countLabel(offeredPayments, "payment")}`,
                              variant: "primary",
                              icon: "chart",
                              loading: model.runState.phase === "running",
                              disabled: model.runState.phase === "running"
                            }).on("click", RoutingPageMessage.ClickedRunSimulation())
                          ),
                          model.chaos
                            ? h.p.class("ds-inline-meta").children(
                                Icon(h, { name: "info", size: 16 }),
                                "The least-used account drops out, and its share moves to the others."
                              )
                            : undefined,
                          optimize === "balanced"
                            ? h.p.class("ds-inline-meta").children(
                                Icon(h, { name: "info", size: 16 }),
                                "Balanced is on: the simulator picks the lower-cost account inside the approval band."
                              )
                            : undefined,
                          model.runState.failure === null ? undefined : FailureBlock(h, model.runState.failure),
                          h.progress
                            .class("ds-progress")
                            .attr("aria-label", "Simulation progress")
                            .attr("max", String(slices))
                            .attr("value", String(model.runState.index)),
                          Section(h, {
                            title: `Simulated share (${countLabel(model.runState.total, "payment")})`,
                            subtitle:
                              shown.down === undefined
                                ? undefined
                                : `${labelOf(shown.down)} is out: its share moved to the others`,
                            children: barsOf(shown.entries, "Share")
                          }),
                          h.div.class("ds-metrics").children(
                            h.div.class("ds-metric").children(
                              h.span.class("ds-metric-label").children("Projected approval rate"),
                              h.span.class("ds-metric-value").children(
                                now === undefined ? "unknown" : formatRate(now)
                              ),
                              h.span.class("ds-metric-hint").children(
                                "Simulated share × measured approval rate."
                              )
                            )
                          )
                        )
                      )
                    )
            }),
            Drawer(h, {
              key: "optimize-sheet",
              open: model.sheetOpen,
              title: "Optimize for",
              subtitle: "Choose what routing weighs when it ranks eligible accounts.",
              onClose: () => RoutingPageMessage.ClosedOptimizeSheet(),
              onOpen: () => RoutingPageMessage.OpenedOptimizeSheet(),
              onSettled: () => RoutingPageMessage.SettledOptimizeSheet(),
              body: h.div.class("ds-form").children(
                SelectField(h, {
                  key: "optimize",
                  props: {
                    name: "optimize",
                    label: "Optimize for",
                    value: optimize,
                    placeholder: "Approval",
                    hint: "",
                    invalid: "",
                    compact: false,
                    disabled: false,
                    hideLabel: false,
                    items: [
                      { value: "approval", label: "Approval" },
                      { value: "balanced", label: "Balanced (approval and cost)" }
                    ]
                  },
                  onEmit: ({ value }) => RoutingPageMessage.UpdatedOptimize({ value })
                })
              ),
              footer: [
                IconButton(h, {
                  icon: "close",
                  label: "Cancel",
                  tooltip: "Close without saving",
                  variant: "ghost"
                }).on("click", RoutingPageMessage.ClosedOptimizeSheet()),
                Button(h, { label: "Save", variant: "primary", icon: "check" }).on(
                  "click",
                  RoutingPageMessage.ClickedSaveOptimize()
                )
              ]
            })
          )
        }
      })
    )
  }
})

export const RoutingPage = RoutingPageNoDeps.pipe(
  Component.provide([
    GetRoutingConfig.layer,
    ListConnectors.layer,
    GetOverview.layer,
    ListPayments.layer,
    SaveRoutingConfig.layer,
    RunRoutingSimulation.layer
  ])
)
