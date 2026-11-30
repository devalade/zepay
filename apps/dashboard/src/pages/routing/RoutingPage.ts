import { CurrencyCode, currencyCodes, toMinor } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import {
  PaymentMethodKind,
  RoutingConfig,
  RoutingOptimization,
  RoutingSimulation,
  RoutingSimulationRequest,
  paymentMethodKinds
} from "@zepay/api-spec"
import { definitionOf } from "@zepay/connectors"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Badge,
  BarList,
  Button,
  Checkbox,
  countLabel,
  Drawer,
  EmptyState,
  Icon,
  MoneyField,
  NumberField,
  Section,
  SelectField,
  TextField
} from "@zepay/ui"
import type { Tone } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { ProviderBrand } from "#components/ProviderName"
import { formatAmount, formatCount, formatMoney, formatRate, formatShare } from "#domain/money"
import { ConnectorsTag, RoutingTag } from "#domain/tags"
import { GetOverview } from "#queries/analytics"
import { ListConnectors } from "#queries/connectors"
import { GetRoutingConfig } from "#queries/routing"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

const slices = 10

const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)
const decodeMethod = Schema.decodeUnknownOption(PaymentMethodKind)
const decodeOptimization = Schema.decodeUnknownOption(RoutingOptimization)

const sum = (values: ReadonlyArray<number>): number => values.reduce((total, value) => total + value, 0)

const optimizeLabel = (optimize: RoutingOptimization): string =>
  optimize === "balanced" ? "Balanced (approval and cost)" : "Approval"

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
  UpdatedSampleSize: { value: Schema.String },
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

const RunForm = Schema.Struct({
  amount: Schema.String,
  currency: CurrencyCode,
  method: PaymentMethodKind,
  country: Schema.String,
  sampleSize: Schema.String,
  chaos: Schema.Boolean
})

type RunForm = typeof RunForm.Type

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
  run: RunForm,
  runState: RunState,
  notice: Schema.NullOr(Schema.String),
  saveFailure: Schema.NullOr(ZepayFailure)
})

type RoutingPageModel = typeof RoutingPageModel.Type

const requestOf = (form: RunForm): RoutingSimulationRequest | undefined => {
  const minor = toMinor(form.amount, form.currency)
  if (Option.isNone(minor)) {
    return undefined
  }
  const amount: Money = { currency: form.currency, amount: minor.value }
  const parsed = Number.parseInt(form.sampleSize, 10)
  const wanted = Number.isNaN(parsed) ? 1000 : parsed
  const country = form.country.trim().toUpperCase()
  return {
    amount,
    currency: form.currency,
    method: form.method,
    ...(country === "" ? undefined : { country }),
    sampleSize: Math.max(slices, Math.floor(wanted / slices) * slices)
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
    selections[entry.connectorAccountId] = (selections[entry.connectorAccountId] ?? 0) + entry.selections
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

const entriesOf = (selections: Record<string, number>, total: number): ReadonlyArray<Share> =>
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

interface AccountRoute {
  readonly id: string
  readonly connector: string
  readonly name: string
  readonly enabled: boolean
  readonly breakerOpen: boolean
  readonly rate: number | undefined
  readonly cost: Money | undefined
  readonly payments: number
}

interface RouteRow {
  readonly key: string
  readonly currency: CurrencyCode
  readonly method: PaymentMethodKind
  readonly accounts: ReadonlyArray<AccountRoute>
}

const methodLabel = (method: PaymentMethodKind): string => method.replaceAll("_", " ")

const isEligible = (account: AccountRoute): boolean => account.enabled && !account.breakerOpen

const routeRank = (account: AccountRoute): number => {
  if (isEligible(account)) {
    return 0
  }
  return account.enabled ? 1 : 2
}

const byApproval = (left: AccountRoute, right: AccountRoute): number =>
  (right.rate ?? -1) - (left.rate ?? -1) || left.name.localeCompare(right.name)

const byCost = (left: AccountRoute, right: AccountRoute): number =>
  Number((left.cost?.amount ?? BigInt(Number.MAX_SAFE_INTEGER)) - (right.cost?.amount ?? BigInt(Number.MAX_SAFE_INTEGER))) ||
  byApproval(left, right)

const orderForOptimization = (
  accounts: ReadonlyArray<AccountRoute>,
  optimize: RoutingOptimization
): ReadonlyArray<AccountRoute> => {
  const eligible = accounts.filter(isEligible)
  if (optimize === "approval") {
    return eligible.toSorted(byApproval)
  }
  const best = Math.max(...eligible.map((account) => account.rate ?? 0))
  const band = best - 0.05
  const inside = eligible.filter((account) => account.rate !== undefined && account.rate >= band)
  const outside = eligible.filter((account) => account.rate === undefined || account.rate < band)
  return [...inside.toSorted(byCost), ...outside.toSorted(byApproval)]
}

const routesOf = (
  accounts: ReadonlyArray<{ readonly id: string; readonly connector: string; readonly label?: string; readonly status: "enabled" | "disabled" }>,
  byConnector: ReadonlyArray<{
    readonly connectorAccountId: string
    readonly authorizationRate: number
    readonly costPerApproval: Money
    readonly payments: number
  }>,
  optimize: RoutingOptimization
): ReadonlyArray<RouteRow> => {
  const analytics = new Map(byConnector.map((row) => [row.connectorAccountId, row]))
  const grouped = new Map<string, { currency: CurrencyCode; method: PaymentMethodKind; accounts: Array<AccountRoute> }>()
  for (const account of accounts) {
    const definition = definitionOf(account.connector)
    if (definition === undefined) {
      continue
    }
    const row = analytics.get(account.id)
    const route: AccountRoute = {
      id: account.id,
      connector: account.connector,
      name: account.label ?? definition.label,
      enabled: account.status === "enabled",
      breakerOpen: row !== undefined && row.payments >= 3 && row.authorizationRate < 0.5,
      rate: row?.authorizationRate,
      cost: row?.costPerApproval,
      payments: row?.payments ?? 0
    }
    for (const method of definition.capabilities.methods) {
      for (const currency of definition.capabilities.currencies) {
        const key = `${currency}|${method}`
        const bucket = grouped.get(key) ?? { currency, method, accounts: [] }
        bucket.accounts.push(route)
        grouped.set(key, bucket)
      }
    }
  }
  return [...grouped.values()]
    .map((row) => {
      const eligible = orderForOptimization(row.accounts, optimize)
      const rest = row.accounts
        .filter((account) => !isEligible(account))
        .toSorted((left, right) => routeRank(left) - routeRank(right) || byApproval(left, right))
      return { key: `${row.currency}|${row.method}`, currency: row.currency, method: row.method, accounts: [...eligible, ...rest] }
    })
    .toSorted((left, right) => {
      const leftPayments = sum(left.accounts.map((account) => account.payments))
      const rightPayments = sum(right.accounts.map((account) => account.payments))
      return (
        Number(rightPayments > 0) - Number(leftPayments > 0) ||
        left.currency.localeCompare(right.currency) ||
        paymentMethodKinds.indexOf(left.method) - paymentMethodKinds.indexOf(right.method)
      )
    })
}

const breakerBadge = <M>(h: Html.H<M>, account: AccountRoute) => {
  const tone: Tone = !account.enabled ? "neutral" : account.breakerOpen ? "danger" : "ok"
  const label = !account.enabled ? "Off" : account.breakerOpen ? "Breaker open" : "Healthy"
  return Badge(h, label, tone)
}

const currencyItems = currencyCodes.map((currency) => ({ value: currency, label: currency }))
const methodItems = paymentMethodKinds.map((method) => ({
  value: method,
  label: methodLabel(method)
}))

export const RoutingPageNoDeps = Html.component({
  name: "RoutingPage",
  model: RoutingPageModel,
  message: RoutingPageMessage,
  queries: {
    routing: { query: GetRoutingConfig, args: () => ({}) },
    connectors: { query: ListConnectors, args: () => ({}) },
    overview: { query: GetOverview, args: () => ({}) }
  }
}).make({
  init: () => ({
    sheetOpen: false,
    optimize: null,
    run: {
      amount: "250.00",
      currency: "NGN",
      method: "card",
      country: "NG",
      sampleSize: String(slices * 100),
      chaos: false
    },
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
      UpdatedAmount: ({ value }) => $.evolve({ run: (run) => ({ ...run, amount: value }) }),
      UpdatedCurrency: ({ value }) =>
        $.evolve({
          run: (run) => {
            const currency = decodeCurrency(value)
            return Option.isNone(currency) ? run : { ...run, currency: currency.value }
          }
        }),
      UpdatedMethod: ({ value }) =>
        $.evolve({
          run: (run) => {
            const method = decodeMethod(value)
            return Option.isNone(method) ? run : { ...run, method: method.value }
          }
        }),
      UpdatedCountry: ({ value }) => $.evolve({ run: (run) => ({ ...run, country: value }) }),
      UpdatedSampleSize: ({ value }) => $.evolve({ run: (run) => ({ ...run, sampleSize: value }) }),
      ToggledChaos: ({ checked }) => $.evolve({ run: (run) => ({ ...run, chaos: checked }) }),
      ClickedRunSimulation: () => {
        const request = requestOf($.model.run)
        return request === undefined
          ? $.evolve({ notice: "That amount is not valid for this currency." })
          : $.evolve({ runState: startRun(), notice: null }).run(
              RunRoutingSimulation.make({ request: sliceRequest(request) })
            )
      },
      CompletedRoutingSlice: ({ result }) => {
        const runState = accumulate($.model.runState, result)
        const request = requestOf($.model.run)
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
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: string): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${id}`
    const rates = new Map<string, number>()
    const byConnector = AsyncResult.isSuccess(h.queries.overview) ? h.queries.overview.value.byConnector : []
    for (const row of byConnector) {
      rates.set(row.connectorAccountId, row.authorizationRate)
    }

    const currentEntries = entriesOf(model.runState.selections, model.runState.total)
    const shown = model.run.chaos ? chaosProjection(currentEntries) : { entries: currentEntries, down: undefined }
    const now = projectedRate(shown.entries, rates)
    const minor = toMinor(model.run.amount, model.run.currency)
    const sampleMoney: Money = { currency: model.run.currency, amount: Option.getOrElse(minor, () => 0n) }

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

    return h.div.class("page").children(
      model.notice === null ? undefined : h.p.class("ds-notice").attr("role", "status").children(model.notice),
      model.saveFailure === null ? undefined : FailureBlock(h, model.saveFailure),
      AsyncResult.matchWithError(h.queries.routing, {
        onInitial: () => LoadingBlock(h, "Loading the routing configuration…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: config }) => {
          const optimize = model.optimize ?? config.optimize ?? "approval"
          const routes = routesOf(accounts, byConnector, optimize)

          return h.div.class("stack").children(
            Section(h, {
              title: "How payments are routed",
              subtitle:
                optimize === "balanced"
                  ? "Eligible accounts are ranked by recent approvals, then by cost inside the approval band."
                  : "Eligible accounts are ranked by recent approvals for similar payments.",
              flush: true,
              children:
                routes.length === 0
                  ? EmptyState(h, {
                      title: "No accounts can take a payment",
                      hint: "Add a provider account to start routing.",
                      icon: "providers"
                    })
                  : h.div.class("route-list").children(
                      routes.map((route) =>
                        h.div.key(route.key).class("route-row").children(
                          h.div.class("route-pair").children(
                            h.span.class("route-currency").children(route.currency),
                            h.span.class("route-method").children(methodLabel(route.method))
                          ),
                          h.div.class("route-accounts").children(
                            route.accounts.map((account, index) => {
                              const eligible = isEligible(account)
                              return h.div.key(account.id).class("route-account", !eligible && "is-out").children(
                                h.span.class("route-rank").children(eligible ? `${index + 1}.` : ""),
                                h.span.class("route-name").children(
                                  ProviderBrand(h, { connector: account.connector, name: account.name })
                                ),
                                h.span.class("route-meta").children(
                                  account.rate === undefined ? "No approval data" : formatRate(account.rate),
                                  " · ",
                                  account.cost === undefined
                                    ? "No cost data"
                                    : `${formatAmount(account.cost.amount, account.cost.currency)} ${account.cost.currency} / approval`
                                ),
                                breakerBadge(h, account)
                              )
                            })
                          )
                        )
                      )
                    )
            }),
            Section(h, {
              title: "Optimize for",
              children: h.div.class("ds-form").children(
                h.p.class("route-optimize").children(optimizeLabel(optimize)),
                h.p.class("ds-inline-meta").children(
                  optimize === "balanced"
                    ? "Balanced ranks the eligible accounts by expected net, only among accounts within 5 points of the best approval estimate."
                    : "Approval ranks eligible accounts by their recent approval estimate and ignores fees."
                ),
                h.div.class("ds-form-actions").children(
                  Button(h, { label: "Edit", size: "sm", variant: "secondary", icon: "settingsSliders" }).on(
                    "click",
                    RoutingPageMessage.OpenedOptimizeSheet()
                  )
                )
              )
            }),
            h.div.attr("id", "simulator").children(
              Section(h, {
                title: "Simulator",
                children: h.div.class("ds-form").children(
                  h.div.class("ds-form-row").children(
                    MoneyField(h, {
                      name: "sim-amount",
                      label: "Amount",
                      currency: model.run.currency,
                      value: model.run.amount,
                      onInput: (value) => RoutingPageMessage.UpdatedAmount({ value })
                    }),
                    SelectField(h, {
                      key: "sim-currency",
                      props: {
                        name: "sim-currency",
                        label: "Simulated currency",
                        value: model.run.currency,
                        placeholder: "NGN",
                        hint: "",
                        invalid: "",
                        compact: false,
                        disabled: false,
                        hideLabel: false,
                        items: currencyItems
                      },
                      onEmit: ({ value }) => RoutingPageMessage.UpdatedCurrency({ value })
                    }),
                    SelectField(h, {
                      key: "sim-method",
                      props: {
                        name: "sim-method",
                        label: "Simulated method",
                        value: model.run.method,
                        placeholder: "card",
                        hint: "",
                        invalid: "",
                        compact: false,
                        disabled: false,
                        hideLabel: false,
                        items: methodItems
                      },
                      onEmit: ({ value }) => RoutingPageMessage.UpdatedMethod({ value })
                    }),
                    TextField(h, {
                      name: "sim-country",
                      label: "Country",
                      value: model.run.country,
                      placeholder: "NG",
                      maxLength: 2,
                      onInput: (value) => RoutingPageMessage.UpdatedCountry({ value })
                    }),
                    NumberField(h, {
                      key: "sim-sample",
                      props: {
                        name: "sim-sample",
                        label: "Payments",
                        value: model.run.sampleSize,
                        hint: "",
                        min: 10,
                        max: 100_000,
                        step: 10,
                        suffix: ""
                      },
                      onEmit: ({ value }) => RoutingPageMessage.UpdatedSampleSize({ value })
                    })
                  ),
                  h.div.class("ds-form-actions").children(
                    Checkbox(h, {
                      key: "sim-chaos",
                      props: {
                        label: "Chaos: take the least-selected account out",
                        checked: model.run.chaos,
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
                          : `Run ${countLabel(Number(model.run.sampleSize), "payment")}`,
                      variant: "primary",
                      icon: "chart",
                      loading: model.runState.phase === "running",
                      disabled: model.runState.phase === "running"
                    }).on("click", RoutingPageMessage.ClickedRunSimulation())
                  ),
                  model.run.chaos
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
                      h.span.class("ds-metric-value").children(now === undefined ? "unknown" : formatRate(now)),
                      h.span.class("ds-metric-hint").children("Simulated share × measured approval rate.")
                    ),
                    h.div.class("ds-metric").children(
                      h.span.class("ds-metric-label").children("Sample"),
                      h.span.class("ds-metric-value").children(formatMoney(sampleMoney)),
                      h.span.class("ds-metric-hint").children(
                        `${methodLabel(model.run.method)} · ${model.run.country === "" ? "any country" : model.run.country}`
                      )
                    )
                  )
                )
              })
            ),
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
                Button(h, { label: "Save", variant: "primary", icon: "check" }).on(
                  "click",
                  RoutingPageMessage.ClickedSaveOptimize()
                ),
                Button(h, { label: "Cancel", variant: "ghost" }).on(
                  "click",
                  RoutingPageMessage.ClosedOptimizeSheet()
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
    SaveRoutingConfig.layer,
    RunRoutingSimulation.layer
  ])
)
