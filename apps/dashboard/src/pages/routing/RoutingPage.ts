import { ConnectorAccountId, CurrencyCode, currencyCodes, toMinor } from "@zepay/domain"
import type { Money } from "@zepay/domain"
import { PaymentMethodKind, RoutingConfig, RoutingSimulation, RoutingSimulationRequest, paymentMethodKinds } from "@zepay/api-spec"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { BarList } from "#components/BarList"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { ArrowDownIcon, ArrowUpIcon, CloseIcon } from "#components/Icons"
import { PageHead, Sheet } from "#components/Sheet"
import { formatCount, formatMoney, formatRate, formatShare, shortId } from "#domain/money"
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

const conditionLabel = (condition: RoutingCondition): string => {
  const parts = [
    condition.currency,
    condition.method === undefined ? undefined : condition.method.replaceAll("_", " "),
    condition.country,
    condition.captureMode === undefined ? undefined : `capture ${condition.captureMode}`,
    condition.amount?.minMinor === undefined ? undefined : `≥ ${condition.amount.minMinor} minor`,
    condition.amount?.maxMinor === undefined ? undefined : `≤ ${condition.amount.maxMinor} minor`
  ].filter((part): part is string => part !== undefined)
  return parts.length === 0 ? "any payment" : parts.join(" · ")
}

const sum = (values: ReadonlyArray<number>): number => values.reduce((total, value) => total + value, 0)

export const RoutingPageMessage = UiSchema.TaggedEnum({
  UpdatedRuleId: { value: Schema.String },
  UpdatedRuleCurrency: { value: Schema.String },
  UpdatedRuleMethod: { value: Schema.String },
  UpdatedRuleAccountPick: { value: Schema.String },
  ClickedAddRuleAccount: {},
  ClickedRemoveRuleAccount: { id: Schema.String },
  MovedRuleAccount: { id: Schema.String, direction: Schema.Literals(["up", "down"]) },
  ClickedAddRule: {},
  ClickedRemoveRule: { id: Schema.String },
  UpdatedWeight: { id: Schema.String, value: Schema.String },
  ClickedSaveSplit: {},
  UpdatedExplorationFloor: { value: Schema.String },
  UpdatedBanditDecay: { value: Schema.String },
  ClickedSaveBandit: {},
  UpdatedAmount: { value: Schema.String },
  UpdatedCurrency: { value: Schema.String },
  UpdatedMethod: { value: Schema.String },
  UpdatedCountry: { value: Schema.String },
  UpdatedSampleSize: { value: Schema.String },
  ToggledChaos: {},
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
  ruleAccountPick: Schema.String,
  weights: Schema.Record(Schema.String, Schema.String),
  explorationFloor: Schema.String,
  banditDecay: Schema.String,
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
// projection over the server's own split: the least-selected provider account's
// share is redistributed across the survivors in proportion to their share.
// The view labels it, so nobody reads it as a server simulation.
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
    ruleAccountPick: "",
    weights: {},
    explorationFloor: "0.05",
    banditDecay: "0.98",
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
      UpdatedRuleAccountPick: ({ value }) => $.evolve({ ruleAccountPick: value }),
      ClickedAddRuleAccount: () => {
        const id = $.model.ruleAccountPick
        if (id === "" || $.model.ruleAccounts.includes(id)) {
          return $.evolve({ notice: "Choose a provider account that is not already in the rule." })
        }
        return $.evolve({
          ruleAccounts: (accounts) => [...accounts, id],
          ruleAccountPick: "",
          notice: null
        })
      },
      ClickedRemoveRuleAccount: ({ id }) =>
        $.evolve({ ruleAccounts: (accounts) => accounts.filter((account) => account !== id) }),
      MovedRuleAccount: ({ id, direction }) => {
        const accounts = [...$.model.ruleAccounts]
        const index = accounts.indexOf(id)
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
          return $.evolve({ notice: "The routing configuration has not loaded yet." })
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
          return $.evolve({ notice: "The routing configuration has not loaded yet." })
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
          ? $.evolve({ notice: "Those weights do not match the routing schema." })
          : $.run(SaveRoutingConfig.make({ config: decoded.value }))
      },
      UpdatedExplorationFloor: ({ value }) => $.evolve({ explorationFloor: value }),
      UpdatedBanditDecay: ({ value }) => $.evolve({ banditDecay: value }),
      ClickedSaveBandit: () => {
        const config = $.queries.routing
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "The routing configuration has not loaded yet." })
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
      ToggledChaos: () => $.evolve({ run: (run) => ({ ...run, chaos: !run.chaos }) }),
      ClickedRunSimulation: () => {
        const request = requestOf($.model.run)
        return request === undefined
          ? $.evolve({ notice: "That amount is not a valid minor-unit amount for the chosen currency." })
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
      CompletedSaveRouting: () =>
        $.evolve({
          notice: "Saved. The simulator now runs against this configuration.",
          saveFailure: null
        }),
      FailedSaveRouting: ({ failure }) => $.evolve({ saveFailure: failure })
    }),
  head: () => [Head.title("Routing")],
  view: (h, model) => {
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const labelOf = (id: string): string =>
      accounts.find((candidate) => candidate.id === id)?.label ?? `Account ${shortId(id)}`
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
          note: rates.has(entry.id) ? `auth ${formatRate(rates.get(entry.id) ?? 0)}` : undefined
        })),
        empty: EmptyBlock(h, "No run yet", "Run the simulator to see how this configuration splits traffic.")
      })

    return h.div.class("page").children(
      PageHead(h, {
        title: "Routing",
        hint: "Rules first, then the weighted split, then success-rate learning. Every save is validated against the API's own schema."
      }),
      model.notice === null ? undefined : h.p.class("notice").attr("role", "status").children(model.notice),
      model.saveFailure === null ? undefined : FailureBlock(h, model.saveFailure),
      AsyncResult.matchWithError(h.queries.routing, {
        onInitial: () => LoadingBlock(h, "Loading the routing configuration…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: config }) =>
          h.div.class("stack").children(
            Sheet(h, {
              title: `Rules (${config.rules.length})`,
              hint: "A rule matches on currency, method, country, capture mode and an amount band, and sends the payment to its accounts in order.",
              children: [
                config.rules.length === 0
                  ? EmptyBlock(h, "No rules", "Every payment falls through to the split.")
                  : h.table.class("table table-records").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Rule"),
                          h.th.children("When"),
                          h.th.children("Accounts"),
                          h.th.children("Actions")
                        )
                      ),
                      h.tbody.children(
                        config.rules.map((rule) =>
                          h.tr.key(rule.id).children(
                            h.td.attr("data-label", "Rule").children(h.code.children(rule.id)),
                            h.td.attr("data-label", "When").children(conditionLabel(rule.when)),
                            h.td.attr("data-label", "Accounts").children(rule.accounts.map(labelOf).join(", ")),
                            h.td.attr("data-label", "Actions").children(
                              h.button
                                .attr("type", "button")
                                .attr("aria-label", `Remove rule ${rule.id}`)
                                .on("click", RoutingPageMessage.ClickedRemoveRule({ id: rule.id }))
                                .children("Remove")
                            )
                          )
                        )
                      )
                    ),
                h.div.class("rule-form").children(
                  h.div.class("form-row").children(
                    h.label.class("field").children(
                      h.span.children("Rule id"),
                      h.input
                        .attr("aria-label", "Rule id")
                        .attr("type", "text")
                        .attr("placeholder", "rule_ngn_cards")
                        .value(model.ruleId)
                        .on("input", ({ value }) => RoutingPageMessage.UpdatedRuleId({ value }))
                    ),
                    h.label.class("field").children(
                      h.span.children("Currency"),
                      h.select
                        .attr("aria-label", "Rule currency")
                        .value(model.ruleCurrency)
                        .on("change", ({ value }) => RoutingPageMessage.UpdatedRuleCurrency({ value }))
                        .children(
                          h.option.attr("value", "").children("Any currency"),
                          currencyCodes.map((currency) =>
                            h.option.key(currency).attr("value", currency).children(currency)
                          )
                        )
                    ),
                    h.label.class("field").children(
                      h.span.children("Method"),
                      h.select
                        .attr("aria-label", "Rule method")
                        .value(model.ruleMethod)
                        .on("change", ({ value }) => RoutingPageMessage.UpdatedRuleMethod({ value }))
                        .children(
                          h.option.attr("value", "").children("Any method"),
                          paymentMethodKinds.map((method) =>
                            h.option
                              .key(method)
                              .attr("value", method)
                              .children(method.replaceAll("_", " "))
                          )
                        )
                    )
                  ),
                  h.div.class("account-builder").children(
                    h.div.class("account-builder-head").children(
                      h.span.class("field-label").children("Accounts, in order"),
                      h.p.class("field-hint").children(
                        "The payment tries these provider accounts from top to bottom."
                      )
                    ),
                    model.ruleAccounts.length === 0
                      ? h.p.class("account-empty").children("No provider accounts selected yet.")
                      : h.ol.class("rule-order").children(
                          model.ruleAccounts.map((id, index) =>
                            h.li.key(id).class("rule-order-item").children(
                              h.span.class("rule-order-index").children(String(index + 1)),
                              h.span.class("rule-order-name").children(labelOf(id)),
                              h.div.class("rule-order-actions").children(
                                h.button
                                  .class("icon-action")
                                  .attr("type", "button")
                                  .attr("aria-label", `Move ${labelOf(id)} up`)
                                  .disabled(index === 0)
                                  .on("click", RoutingPageMessage.MovedRuleAccount({ id, direction: "up" }))
                                  .children(ArrowUpIcon(h)),
                                h.button
                                  .class("icon-action")
                                  .attr("type", "button")
                                  .attr("aria-label", `Move ${labelOf(id)} down`)
                                  .disabled(index === model.ruleAccounts.length - 1)
                                  .on("click", RoutingPageMessage.MovedRuleAccount({ id, direction: "down" }))
                                  .children(ArrowDownIcon(h)),
                                h.button
                                  .class("icon-action")
                                  .attr("type", "button")
                                  .attr("aria-label", `Remove ${labelOf(id)} from the rule`)
                                  .on("click", RoutingPageMessage.ClickedRemoveRuleAccount({ id }))
                                  .children(CloseIcon(h))
                              )
                            )
                          )
                        ),
                    h.div.class("account-add").children(
                      h.label.class("field").children(
                        h.span.children("Provider account"),
                        h.select
                          .attr("aria-label", "Provider account to add")
                          .value(model.ruleAccountPick)
                          .on("change", ({ value }) =>
                            RoutingPageMessage.UpdatedRuleAccountPick({ value })
                          )
                          .children(
                            h.option.attr("value", "").children("Choose a provider account"),
                            accounts
                              .filter((account) => !model.ruleAccounts.includes(account.id))
                              .map((account) =>
                                h.option
                                  .key(account.id)
                                  .attr("value", account.id)
                                  .children(account.label ?? `Account ${shortId(account.id)}`)
                              )
                          )
                      ),
                      h.button
                        .attr("type", "button")
                        .disabled(model.ruleAccountPick === "")
                        .on("click", RoutingPageMessage.ClickedAddRuleAccount())
                        .children("Add to rule")
                    )
                  ),
                  h.div.class("form-actions").children(
                    h.button
                      .attr("type", "button")
                      .on("click", RoutingPageMessage.ClickedAddRule())
                      .children("Add rule")
                  ),
                  accounts.length === 0
                    ? h.p.class("hint").children("No provider accounts to route to yet.")
                    : undefined
                )
              ]
            }),
            Sheet(h, {
              title: "Weighted split",
              hint: "Shares for traffic no rule matches. The simulator uses the same weights.",
              children: [
                config.split === undefined
                  ? EmptyBlock(h, "No split configured", "Without a split, routing divides traffic evenly across enabled accounts.")
                  : h.div.class("form-row").children(
                      config.split.weights.map((entry) =>
                        h.label.key(entry.connectorAccountId).class("field").children(
                          h.span.children(labelOf(entry.connectorAccountId)),
                          h.input
                            .attr("aria-label", `Weight for ${labelOf(entry.connectorAccountId)}`)
                            .attr("type", "number")
                            .attr("min", "1")
                            .value(model.weights[entry.connectorAccountId] ?? String(entry.weight))
                            .on("input", ({ value }) =>
                              RoutingPageMessage.UpdatedWeight({ id: entry.connectorAccountId, value })
                            )
                        )
                      ),
                      h.button
                        .attr("type", "button")
                        .on("click", RoutingPageMessage.ClickedSaveSplit())
                        .children("Save weights")
                    ),
                config.split === undefined
                  ? undefined
                  : h.p.class("hint").children(
                      `Current weights: ${config.split.weights
                        .map((entry) => `${labelOf(entry.connectorAccountId)} ${entry.weight}`)
                        .join(" · ")}`
                    )
              ]
            }),
            Sheet(h, {
              title: "Success-rate learning",
              hint: "Most payments go to the provider account that has recently approved the most similar payments. Zepay keeps testing the others so that choice does not go stale.",
              children: [
                h.div.class("form-row").children(
                  h.label.class("field").children(
                    h.span.children("Exploration floor"),
                    h.input
                      .attr("aria-label", "Exploration floor")
                      .attr("type", "number")
                      .attr("step", "0.01")
                      .attr("min", "0")
                      .attr("max", "1")
                      .value(model.explorationFloor)
                      .on("input", ({ value }) => RoutingPageMessage.UpdatedExplorationFloor({ value })),
                    h.span.class("field-hint").children(
                      "Share of traffic kept for provider accounts that are not leading. 0.05 sends 5% elsewhere."
                    )
                  ),
                  h.label.class("field").children(
                    h.span.children("Decay"),
                    h.input
                      .attr("aria-label", "Learning decay")
                      .attr("type", "number")
                      .attr("step", "0.01")
                      .attr("min", "0.01")
                      .attr("max", "1")
                      .value(model.banditDecay)
                      .on("input", ({ value }) => RoutingPageMessage.UpdatedBanditDecay({ value })),
                    h.span.class("field-hint").children(
                      "How fast older evidence fades. 0.98 keeps a long memory; lower values follow recent results more closely."
                    )
                  )
                ),
                h.div.class("form-actions").children(
                  h.button
                    .attr("type", "button")
                    .on("click", RoutingPageMessage.ClickedSaveBandit())
                    .children("Save learning settings")
                ),
                h.p.class("hint").children(
                  `Saved: exploration floor ${config.bandit.explorationFloor} · decay ${config.bandit.decay} · up to ${config.maxAttempts} attempts per payment.`
                )
              ]
            }),
            h.div.attr("id", "simulator").children(Sheet(h, {
              title: "Simulator",
              hint: "Runs the sample in ten slices so the chart moves while the run progresses. Every slice is a real /v1/routing/simulate call.",
              children: [
                h.div.class("form-row").children(
                  h.label.class("field").children(
                    h.span.children("Amount"),
                    h.input
                      .attr("aria-label", "Simulated amount")
                      .attr("type", "text")
                      .attr("inputmode", "decimal")
                      .value(model.run.amount)
                      .on("input", ({ value }) => RoutingPageMessage.UpdatedAmount({ value }))
                  ),
                  h.label.class("field").children(
                    h.span.children("Currency"),
                    h.select
                      .attr("aria-label", "Simulated currency")
                      .value(model.run.currency)
                      .on("change", ({ value }) => RoutingPageMessage.UpdatedCurrency({ value }))
                      .children(
                        currencyCodes.map((currency) =>
                          h.option.key(currency).attr("value", currency).children(currency)
                        )
                      )
                  ),
                  h.label.class("field").children(
                    h.span.children("Method"),
                    h.select
                      .attr("aria-label", "Simulated method")
                      .value(model.run.method)
                      .on("change", ({ value }) => RoutingPageMessage.UpdatedMethod({ value }))
                      .children(
                        paymentMethodKinds.map((method) =>
                          h.option.key(method).attr("value", method).children(method.replaceAll("_", " "))
                        )
                      )
                  ),
                  h.label.class("field").children(
                    h.span.children("Country"),
                    h.input
                      .attr("aria-label", "Simulated country")
                      .attr("type", "text")
                      .attr("maxlength", "2")
                      .value(model.run.country)
                      .on("input", ({ value }) => RoutingPageMessage.UpdatedCountry({ value }))
                  ),
                  h.label.class("field").children(
                    h.span.children("Payments"),
                    h.input
                      .attr("aria-label", "Sample size")
                      .attr("type", "number")
                      .attr("min", "10")
                      .attr("step", "10")
                      .value(model.run.sampleSize)
                      .on("input", ({ value }) => RoutingPageMessage.UpdatedSampleSize({ value }))
                  ),
                  h.label.class("checkbox").children(
                    h.input
                      .attr("type", "checkbox")
                      .attr("aria-label", "Chaos")
                      .prop("checked", model.run.chaos)
                      .on("change", RoutingPageMessage.ToggledChaos()),
                    h.span.children("Chaos: take the least-selected provider account out")
                  ),
                  h.button
                    .attr("type", "button")
                    .disabled(model.runState.phase === "running")
                    .on("click", RoutingPageMessage.ClickedRunSimulation())
                    .children(
                      model.runState.phase === "running"
                        ? `Running slice ${model.runState.index + 1} of ${slices}`
                        : `Run ${model.run.sampleSize} payments`
                    )
                ),
                model.run.chaos
                  ? h.p.class("hint").children(
                      "Chaos is a projection: the least-selected provider account's share moves to the survivors in proportion to theirs. /v1/routing/simulate has no outage input."
                    )
                  : undefined,
                model.runState.failure === null ? undefined : FailureBlock(h, model.runState.failure),
                h.progress
                  .attr("aria-label", "Simulation progress")
                  .attr("max", String(slices))
                  .attr("value", String(model.runState.index)),
                h.div.class("columns").children(
                  Sheet(h, {
                    title: `After (${formatCount(model.runState.total)} payments)`,
                    hint:
                      shown.down === undefined
                        ? "Selected per provider account in this run."
                        : `${labelOf(shown.down)} is out: its share moved to the survivors.`,
                    children: barsOf(shown.entries, "Share after")
                  }),
                  Sheet(h, {
                    title: `Before (${formatCount(model.runState.previousTotal)} payments)`,
                    hint: "The previous run under its configuration.",
                    children: barsOf(shownPrevious.entries, "Share before")
                  })
                ),
                h.div.class("metrics").children(
                  h.div.class("metric").children(
                    h.p.class("metric-label").children("Projected authorization rate"),
                    h.p.class("metric-value").children(now === undefined ? "unknown" : formatRate(now)),
                    h.p.class("metric-hint").children("Simulated share × measured per-provider rate.")
                  ),
                  h.div.class("metric").children(
                    h.p.class("metric-label").children("Before"),
                    h.p.class("metric-value").children(before === undefined ? "unknown" : formatRate(before)),
                    h.p.class("metric-hint").children(
                      now === undefined || before === undefined
                        ? "Run twice to compare."
                        : `${now - before >= 0 ? "+" : ""}${((now - before) * 100).toFixed(1)} points`
                    )
                  ),
                  h.div.class("metric").children(
                    h.p.class("metric-label").children("Sample"),
                    h.p.class("metric-value").children(formatMoney(sampleMoney)),
                    h.p.class("metric-hint").children(
                      `${model.run.method.replaceAll("_", " ")} · ${model.run.country === "" ? "any country" : model.run.country}`
                    )
                  )
                )
              ]
            }))
          )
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
