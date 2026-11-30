import { ConnectorAccountId, CurrencyCode, currencyCodes, toMinor } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { PaymentMethodKind, RoutingConfig, RoutingOptimization, RoutingSimulation, RoutingSimulationRequest, paymentMethodKinds } from "@zepay/api-spec"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  BarList,
  Button,
  Checkbox,
  countLabel,
  EmptyState,
  Icon,
  MoneyField,
  NumberField,
  OrderedMultiSelect,
  Section,
  SelectField,
  TextField
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatAmount, formatCount, formatMoney, formatRate, formatShare, shortRef } from "#domain/money"
import { ConnectorsTag, RoutingTag } from "#domain/tags"
import { GetOverview } from "#queries/analytics"
import { ListConnectors } from "#queries/connectors"
import { GetRoutingConfig } from "#queries/routing"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

const slices = 10

import type { RoutingCondition, RoutingRule } from "@zepay/api-spec"

const decodeConfig = Schema.decodeUnknownOption(RoutingConfig)
const decodeAccount = Schema.decodeUnknownOption(ConnectorAccountId)
const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)
const decodeMethod = Schema.decodeUnknownOption(PaymentMethodKind)
const decodeOptimization = Schema.decodeUnknownOption(RoutingOptimization)

const conditionLabel = (condition: RoutingCondition): string => {
  const amount = (minor: bigint): string =>
    condition.currency === undefined
      ? `amount ${formatCount(Number(minor))}`
      : formatAmount(minor, condition.currency)
  const parts = [
    condition.currency,
    condition.method === undefined ? undefined : condition.method.replaceAll("_", " "),
    condition.country,
    condition.captureMode === undefined ? undefined : `${condition.captureMode} capture`,
    condition.amount?.minMinor === undefined ? undefined : `from ${amount(condition.amount.minMinor)}`,
    condition.amount?.maxMinor === undefined ? undefined : `up to ${amount(condition.amount.maxMinor)}`
  ].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? "any payment" : parts.join(" · ")
}

const sum = (values: ReadonlyArray<number>): number => values.reduce((total, value) => total + value, 0)

export const RoutingPageMessage = UiSchema.TaggedEnum({
  UpdatedRuleId: { value: Schema.String },
  UpdatedRuleCurrency: { value: Schema.String },
  UpdatedRuleMethod: { value: Schema.String },
  AddedRuleAccount: { value: Schema.String },
  RemovedRuleAccount: { value: Schema.String },
  MovedRuleAccount: { value: Schema.String, direction: Schema.Literals(["up", "down"]) },
  ClickedAddRule: {},
  ClickedRemoveRule: { id: Schema.String },
  UpdatedWeight: { id: Schema.String, value: Schema.String },
  ClickedSaveSplit: {},
  UpdatedExplorationFloor: { value: Schema.String },
  UpdatedBanditDecay: { value: Schema.String },
  ClickedSaveBandit: {},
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
  previous: Schema.Array(Schema.Struct({ id: Schema.String, selections: Schema.Int })),
  previousTotal: Schema.Int,
  failure: Schema.NullOr(ZepayFailure)
})

type RunState = typeof RunState.Type

const emptyRunState: RunState = {
  phase: "idle",
  index: 0,
  selections: {},
  total: 0,
  previous: [],
  previousTotal: 0,
  failure: null
}

const RoutingPageModel = Schema.Struct({
  ruleId: Schema.String,
  ruleCurrency: Schema.String,
  ruleMethod: Schema.String,
  ruleAccounts: Schema.Array(Schema.String),
  weights: Schema.Record(Schema.String, Schema.String),
  explorationFloor: Schema.String,
  banditDecay: Schema.String,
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

const startRun = (run: RunState): RunState => ({
  phase: "running",
  index: 0,
  selections: {},
  total: 0,
  previous: Object.entries(run.selections).map(([id, selections]) => ({ id, selections })),
  previousTotal: run.total,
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
// projection over the server's own split.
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

const ruleOf = (model: RoutingPageModel): RoutingRule | undefined => {
  const id = model.ruleId.trim()
  const accounts = model.ruleAccounts.flatMap((part) => {
    const decoded = decodeAccount(part)
    return Option.isNone(decoded) ? [] : [decoded.value]
  })
  const [firstAccount, ...rest] = accounts
  if (id === "" || firstAccount === undefined) {
    return undefined
  }
  const currency = decodeCurrency(model.ruleCurrency)
  const method = decodeMethod(model.ruleMethod)
  return {
    id,
    when: {
      ...(Option.isNone(currency) ? undefined : { currency: currency.value }),
      ...(Option.isNone(method) ? undefined : { method: method.value })
    },
    accounts: [firstAccount, ...rest]
  }
}

const currencyItems = currencyCodes.map((currency) => ({ value: currency, label: currency }))
const methodItems = paymentMethodKinds.map((method) => ({
  value: method,
  label: method.replaceAll("_", " ")
}))

const shareBar = <M>(
  h: Html.H<M>,
  entries: ReadonlyArray<{ readonly key: string; readonly share: number; readonly label: string }>
) =>
  h.div
    .class("ds-share-bar")
    .attr("role", "img")
    .attr("aria-label", entries.map((entry) => `${entry.label} ${formatShare(entry.share)}`).join(", "))
    .children(
      entries.slice(0, 3).map((entry) =>
        h.span
          .key(entry.key)
          .style({ width: `${Math.max(2, entry.share * 100)}%` })
          .attr("title", `${entry.label} ${formatShare(entry.share)}`)
      )
    )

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
    ruleId: "",
    ruleCurrency: "NGN",
    ruleMethod: "card",
    ruleAccounts: [],
    weights: {},
    explorationFloor: "0.05",
    banditDecay: "0.98",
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
      UpdatedRuleId: ({ value }) => $.evolve({ ruleId: value }),
      UpdatedRuleCurrency: ({ value }) => $.evolve({ ruleCurrency: value }),
      UpdatedRuleMethod: ({ value }) => $.evolve({ ruleMethod: value }),
      AddedRuleAccount: ({ value }) =>
        $.model.ruleAccounts.includes(value)
          ? $.evolve({ notice: "That provider account is already in the rule." })
          : $.evolve({ ruleAccounts: (accounts) => [...accounts, value], notice: null }),
      RemovedRuleAccount: ({ value }) =>
        $.evolve({ ruleAccounts: (accounts) => accounts.filter((account) => account !== value) }),
      MovedRuleAccount: ({ value, direction }) => {
        const accounts = [...$.model.ruleAccounts]
        const index = accounts.indexOf(value)
        const target = direction === "up" ? index - 1 : index + 1
        if (index === -1 || target < 0 || target >= accounts.length) {
          return $.model
        }
        const [moved] = accounts.splice(index, 1)
        if (moved === undefined) {
          return $.model
        }
        accounts.splice(target, 0, moved)
        return $.evolve({ ruleAccounts: accounts })
      },
      ClickedAddRule: () => {
        const config = $.queries.routing
        const rule = ruleOf($.model)
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "Routing is still loading." })
        }
        if (rule === undefined) {
          return $.evolve({ notice: "A rule needs an id and at least one provider account." })
        }
        return $.evolve({ notice: null }).run(
          SaveRoutingConfig.make({ config: { ...config.value, rules: [...config.value.rules, rule] } })
        )
      },
      ClickedRemoveRule: ({ id }) => {
        const config = $.queries.routing
        return AsyncResult.isSuccess(config)
          ? $.run(
              SaveRoutingConfig.make({
                config: { ...config.value, rules: config.value.rules.filter((rule) => rule.id !== id) }
              })
            )
          : $.model
      },
      UpdatedWeight: ({ id, value }) =>
        $.evolve({ weights: (weights) => ({ ...weights, [id]: value }) }),
      ClickedSaveSplit: () => {
        const config = $.queries.routing
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "Routing is still loading." })
        }
        const weights = Object.entries($.model.weights).flatMap(([id, text]) => {
          const account = decodeAccount(id)
          const weight = Number.parseInt(text, 10)
          return Option.isNone(account) || !Number.isInteger(weight) || weight < 1
            ? []
            : [{ connectorAccountId: account.value, weight }]
        })
        const [firstWeight, ...restWeights] = weights
        if (firstWeight === undefined) {
          return $.evolve({ notice: "Set at least one weight above zero." })
        }
        const next: RoutingConfig = { ...config.value, split: { weights: [firstWeight, ...restWeights] } }
        const decoded = decodeConfig(next)
        return Option.isNone(decoded)
          ? $.evolve({ notice: "Those weights are not valid." })
          : $.run(SaveRoutingConfig.make({ config: decoded.value }))
      },
      UpdatedExplorationFloor: ({ value }) => $.evolve({ explorationFloor: value }),
      UpdatedBanditDecay: ({ value }) => $.evolve({ banditDecay: value }),
      ClickedSaveBandit: () => {
        const config = $.queries.routing
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "Routing is still loading." })
        }
        const next: RoutingConfig = {
          ...config.value,
          bandit: {
            explorationFloor: Number.parseFloat($.model.explorationFloor),
            decay: Number.parseFloat($.model.banditDecay)
          }
        }
        const decoded = decodeConfig(next)
        return Option.isNone(decoded)
          ? $.evolve({ notice: "Exploration floor must be 0 to 1 and decay above 0 up to 1." })
          : $.run(SaveRoutingConfig.make({ config: decoded.value }))
      },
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
          : $.evolve({ runState: startRun($.model.runState), notice: null }).run(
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
          ...(config.optimize === undefined ? undefined : { optimize: config.optimize })
        }),
      FailedSaveRouting: ({ failure }) => $.evolve({ saveFailure: failure })
    }),
  head: () => [Head.title("Routing")],
  view: (h, model) => {
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: string): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortRef(id)}`
    const rates = new Map<string, number>()
    if (AsyncResult.isSuccess(h.queries.overview)) {
      for (const row of h.queries.overview.value.byConnector) {
        rates.set(row.connectorAccountId, row.authorizationRate)
      }
    }

    const currentEntries = entriesOf(model.runState.selections, model.runState.total)
    const previousSelections: Record<string, number> = {}
    for (const entry of model.runState.previous) {
      previousSelections[entry.id] = entry.selections
    }
    const previousEntries = entriesOf(previousSelections, model.runState.previousTotal)
    const shown = model.run.chaos ? chaosProjection(currentEntries) : { entries: currentEntries, down: undefined }
    const shownPrevious = model.run.chaos ? chaosProjection(previousEntries) : { entries: previousEntries, down: undefined }
    const now = projectedRate(shown.entries, rates)
    const before = projectedRate(shownPrevious.entries, rates)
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
          hint: "Run the simulator to see how this configuration splits traffic.",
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
          const splitWeights = config.split?.weights ?? []
          const weightEntries = splitWeights.map((entry) => {
            const text = model.weights[entry.connectorAccountId] ?? String(entry.weight)
            const parsed = Number.parseInt(text, 10)
            return {
              key: entry.connectorAccountId,
              label: labelOf(entry.connectorAccountId),
              share: Number.isFinite(parsed) && parsed > 0 ? parsed : 0
            }
          })
          const weightTotal = sum(weightEntries.map((entry) => entry.share))
          const shares = weightEntries.map((entry) => ({
            ...entry,
            share: weightTotal === 0 ? 0 : entry.share / weightTotal
          }))
          const optimize = model.optimize ?? config.optimize ?? "approval"

          return h.div.class("stack").children(
            Section(h, {
              title: `Rules (${config.rules.length})`,
              flush: true,
              children:
                config.rules.length === 0
                  ? EmptyState(h, {
                      title: "No rules",
                      hint: "Every payment goes to the split instead.",
                      icon: "routing"
                    })
                  : h.table.class("ds-table", "rules-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Rule"),
                          h.th.children("When"),
                          h.th.children("Accounts"),
                          h.th.children("")
                        )
                      ),
                      h.tbody.children(
                        config.rules.map((rule) =>
                          h.tr.key(rule.id).children(
                            h.td.children(h.code.children(rule.id)),
                            h.td.children(conditionLabel(rule.when)),
                            h.td.children(rule.accounts.map(labelOf).join(" → ")),
                            h.td.children(
                              h.div.class("ds-row-actions").children(
                                Button(h, {
                                  label: "Remove",
                                  size: "sm",
                                  variant: "ghost"
                                }).on("click", RoutingPageMessage.ClickedRemoveRule({ id: rule.id }))
                              )
                            )
                          )
                        )
                      )
                    )
            }),
            Section(h, {
              title: "Rule builder",
              subtitle: "Tries these accounts in order",
              children: h.div.class("ds-form").children(
                h.div.class("ds-form-row").children(
                  TextField(h, {
                    name: "rule-id",
                    label: "Rule id",
                    value: model.ruleId,
                    placeholder: "rule_ngn_cards",
                    mono: true,
                    onInput: (value) => RoutingPageMessage.UpdatedRuleId({ value })
                  }),
                  SelectField(h, {
                    key: "rule-currency",
                    props: {
                      name: "rule-currency",
                      label: "Rule currency",
                      value: model.ruleCurrency,
                      placeholder: "Any currency",
                      hint: "",
                      invalid: "",
                      compact: false,
                      disabled: false,
                      hideLabel: false,
                      items: [{ value: "", label: "Any currency" }, ...currencyItems]
                    },
                    onEmit: ({ value }) => RoutingPageMessage.UpdatedRuleCurrency({ value })
                  }),
                  SelectField(h, {
                    key: "rule-method",
                    props: {
                      name: "rule-method",
                      label: "Rule method",
                      value: model.ruleMethod,
                      placeholder: "Any method",
                      hint: "",
                      invalid: "",
                      compact: false,
                      disabled: false,
                      hideLabel: false,
                      items: [{ value: "", label: "Any method" }, ...methodItems]
                    },
                    onEmit: ({ value }) => RoutingPageMessage.UpdatedRuleMethod({ value })
                  })
                ),
                OrderedMultiSelect(h, {
                  key: "rule-accounts",
                  props: {
                    label: "Accounts, in order",
                    hint: "If one fails, the next account tries the payment.",
                    empty: "No provider accounts selected yet.",
                    placeholder: "Choose a provider account",
                    options: accounts.map((account) => ({
                      value: account.id,
                      label: account.label ?? `Account ${shortRef(account.id)}`
                    })),
                    selected: model.ruleAccounts
                  },
                  onEmit: (event) => {
                    switch (event._tag) {
                      case "Added":
                        return RoutingPageMessage.AddedRuleAccount({ value: event.value })
                      case "Removed":
                        return RoutingPageMessage.RemovedRuleAccount({ value: event.value })
                      case "Moved":
                        return RoutingPageMessage.MovedRuleAccount({
                          value: event.value,
                          direction: event.direction
                        })
                    }
                  }
                }),
                h.div.class("ds-form-actions").children(
                  Button(h, {
                    label: "Add rule",
                    variant: "primary",
                    icon: "plus",
                    disabled: accounts.length === 0
                  }).on("click", RoutingPageMessage.ClickedAddRule()),
                  accounts.length === 0
                    ? h.span.class("ds-inline-meta").children("No provider accounts to route to yet.")
                    : undefined
                )
              )
            }),
            Section(h, {
              title: "Weighted split",
              subtitle: "Applies when no rule matches",
              children:
                config.split === undefined
                  ? EmptyState(h, {
                      title: "No split configured",
                      hint: "Without a split, traffic is shared evenly across enabled accounts.",
                      icon: "routing"
                    })
                  : h.div.class("ds-form").children(
                      shareBar(h, shares),
                      h.div.class("ds-form-row").children(
                        splitWeights.map((entry) =>
                          NumberField(h, {
                            key: `weight-${entry.connectorAccountId}`,
                            props: {
                              name: `weight-${entry.connectorAccountId}`,
                              label: labelOf(entry.connectorAccountId),
                              value: model.weights[entry.connectorAccountId] ?? String(entry.weight),
                              hint: "",
                              min: 1,
                              max: 1000,
                              step: 1,
                              suffix: ""
                            },
                            onEmit: ({ value }) =>
                              RoutingPageMessage.UpdatedWeight({ id: entry.connectorAccountId, value })
                          })
                        )
                      ),
                      h.div.class("ds-form-actions").children(
                        Button(h, { label: "Save weights", icon: "check" }).on(
                          "click",
                          RoutingPageMessage.ClickedSaveSplit()
                        ),
                        h.span.class("ds-inline-meta").children(
                          splitWeights
                            .map((entry) => `${labelOf(entry.connectorAccountId)} ${entry.weight}`)
                            .join(" · ")
                        )
                      )
                    )
            }),
            Section(h, {
              title: "Success-rate learning",
              subtitle: "Prefers the account that approves similar payments",
              children: h.div.class("ds-form").children(
                h.div.class("ds-form-row").children(
                  NumberField(h, {
                    key: "exploration",
                    props: {
                      name: "exploration-floor",
                      label: "Exploration floor",
                      value: model.explorationFloor,
                      hint: "0.05 keeps 5% of traffic for the others.",
                      min: 0,
                      max: 1,
                      step: 0.01,
                      suffix: ""
                    },
                    onEmit: ({ value }) => RoutingPageMessage.UpdatedExplorationFloor({ value })
                  }),
                  NumberField(h, {
                    key: "decay",
                    props: {
                      name: "learning-decay",
                      label: "Decay",
                      value: model.banditDecay,
                      hint: "0.98 keeps a long memory.",
                      min: 0.01,
                      max: 1,
                      step: 0.01,
                      suffix: ""
                    },
                    onEmit: ({ value }) => RoutingPageMessage.UpdatedBanditDecay({ value })
                  })
                ),
                h.div.class("ds-form-actions").children(
                  Button(h, { label: "Save learning settings", icon: "check" }).on(
                    "click",
                    RoutingPageMessage.ClickedSaveBandit()
                  ),
                  h.span.class("ds-inline-meta").children(
                    `Saved · floor ${config.bandit.explorationFloor} · decay ${config.bandit.decay} · ${countLabel(config.maxAttempts, "attempt")} per payment`
                  )
                )
              )
            }),
            Section(h, {
              title: "Cost-aware routing",
              subtitle: "Balanced stays inside the approval band",
              children: h.div.class("ds-form").children(
                h.div.class("ds-form-row").children(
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
                h.p.class("ds-inline-meta").children(
                  optimize === "balanced"
                    ? "Balanced ranks the default route by expected net, only among accounts within 5 points of the best approval estimate. Rules and splits still win."
                    : "Approval ranks accounts by their recent approval estimate and ignores fees."
                ),
                h.div.class("ds-form-actions").children(
                  Button(h, { label: "Save cost setting", icon: "check" }).on(
                    "click",
                    RoutingPageMessage.ClickedSaveOptimize()
                  ),
                  h.span.class("ds-inline-meta").children(
                    `Saved · ${optimize === "balanced" ? "Balanced" : "Approval"}`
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
                  h.div.class("ds-grid-2").children(
                    Section(h, {
                      title: `After (${countLabel(model.runState.total, "payment")})`,
                      subtitle:
                        shown.down === undefined
                          ? undefined
                          : `${labelOf(shown.down)} is out: its share moved to the others`,
                      children: barsOf(shown.entries, "Share after")
                    }),
                    Section(h, {
                      title: `Before (${countLabel(model.runState.previousTotal, "payment")})`,
                      children: barsOf(shownPrevious.entries, "Share before")
                    })
                  ),
                  h.div.class("ds-metrics").children(
                    h.div.class("ds-metric").children(
                      h.span.class("ds-metric-label").children("Projected approval rate"),
                      h.span.class("ds-metric-value").children(now === undefined ? "unknown" : formatRate(now)),
                      h.span.class("ds-metric-hint").children("Simulated share × measured approval rate.")
                    ),
                    h.div.class("ds-metric").children(
                      h.span.class("ds-metric-label").children("Before"),
                      h.span.class("ds-metric-value").children(before === undefined ? "unknown" : formatRate(before)),
                      h.span.class("ds-metric-hint").children(
                        now === undefined || before === undefined
                          ? "Run twice to compare."
                          : `${now - before >= 0 ? "+" : ""}${((now - before) * 100).toFixed(1)} points`
                      )
                    ),
                    h.div.class("ds-metric").children(
                      h.span.class("ds-metric-label").children("Sample"),
                      h.span.class("ds-metric-value").children(formatMoney(sampleMoney)),
                      h.span.class("ds-metric-hint").children(
                        `${model.run.method.replaceAll("_", " ")} · ${model.run.country === "" ? "any country" : model.run.country}`
                      )
                    )
                  )
                )
              })
            )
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
