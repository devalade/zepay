import { ConnectorAccountId } from "@zepay/domain"
import { ConnectorAccountCreateRequest, ConnectorName, connectorNames } from "@zepay/api-spec"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { PageHead, Sheet } from "#components/Sheet"
import { formatCount, formatMoment, formatRate, shortId } from "#domain/money"
import { connectorTone } from "#domain/tone"
import { ConnectorsTag } from "#domain/tags"
import { GetOverview } from "#queries/analytics"
import { ListConnectors } from "#queries/connectors"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export const ConnectorsPageMessage = UiSchema.TaggedEnum({
  PickedConnector: { value: Schema.String },
  UpdatedLabel: { value: Schema.String },
  UpdatedApiKey: { value: Schema.String },
  UpdatedWebhookSecret: { value: Schema.String },
  ClickedAddAccount: {},
  CompletedAddAccount: {},
  FailedAddAccount: { failure: ZepayFailure },
  ClickedTestAccount: { id: Schema.String },
  CompletedTestAccount: { id: Schema.String, ok: Schema.Boolean, latencyMs: Schema.Int },
  FailedTestAccount: { id: Schema.String, failure: ZepayFailure },
  ClickedSetAccountStatus: { id: Schema.String, status: Schema.Literals(["enabled", "disabled"]) },
  CompletedSetAccountStatus: {},
  FailedSetAccountStatus: { failure: ZepayFailure }
})

export class AddConnectorAccount extends Command.Service<AddConnectorAccount>()(
  "dashboard/AddConnectorAccount",
  {
    args: { account: ConnectorAccountCreateRequest },
    success: ConnectorsPageMessage,
    invalidates: () => [ConnectorsTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ account }) =>
        zepay.connectorAccounts.create(account).pipe(
          Effect.match({
            onSuccess: () => ConnectorsPageMessage.CompletedAddAccount(),
            onFailure: (failure) => ConnectorsPageMessage.FailedAddAccount({ failure })
          })
        )
    })
  )
}

export class TestConnectorAccount extends Command.Service<TestConnectorAccount>()(
  "dashboard/TestConnectorAccount",
  {
    args: { id: ConnectorAccountId },
    success: ConnectorsPageMessage
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.connectorAccounts.test(id).pipe(
          Effect.match({
            onSuccess: (result) =>
              ConnectorsPageMessage.CompletedTestAccount({
                id,
                ok: result.ok,
                latencyMs: result.latencyMs
              }),
            onFailure: (failure) => ConnectorsPageMessage.FailedTestAccount({ id, failure })
          })
        )
    })
  )
}

export class SetConnectorAccountStatus extends Command.Service<SetConnectorAccountStatus>()(
  "dashboard/SetConnectorAccountStatus",
  {
    args: { id: ConnectorAccountId, status: Schema.Literals(["enabled", "disabled"]) },
    success: ConnectorsPageMessage,
    invalidates: () => [ConnectorsTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id, status }) =>
        zepay.connectorAccounts.update(id, { status }).pipe(
          Effect.match({
            onSuccess: () => ConnectorsPageMessage.CompletedSetAccountStatus(),
            onFailure: (failure) => ConnectorsPageMessage.FailedSetAccountStatus({ failure })
          })
        )
    })
  )
}

type ConnectorCredentials = ConnectorAccountCreateRequest["credentials"]

const credentialsOf = (model: {
  readonly apiKey: string
  readonly webhookSecret: string
}): ConnectorCredentials => {
  if (model.apiKey !== "" && model.webhookSecret !== "") {
    return { api_key: model.apiKey, webhook_secret: model.webhookSecret }
  }
  return model.apiKey !== ""
    ? { api_key: model.apiKey }
    : model.webhookSecret !== ""
      ? { webhook_secret: model.webhookSecret }
      : {}
}

const decodeConnector = Schema.decodeUnknownOption(ConnectorName)
const decodeAccountId = Schema.decodeUnknownOption(ConnectorAccountId)

export const ConnectorsPageNoDeps = Html.component({
  name: "ConnectorsPage",
  model: Schema.Struct({
    connector: Schema.String,
    label: Schema.String,
    apiKey: Schema.String,
    webhookSecret: Schema.String,
    tests: Schema.Record(Schema.String, Schema.String),
    notice: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(ZepayFailure)
  }),
  message: ConnectorsPageMessage,
  queries: {
    connectors: { query: ListConnectors, args: () => ({}) },
    overview: { query: GetOverview, args: () => ({}) }
  }
}).make({
  init: () => ({
    connector: "simulator",
    label: "",
    apiKey: "",
    webhookSecret: "",
    tests: {},
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    ConnectorsPageMessage.match(message, {
      PickedConnector: ({ value }) => $.evolve({ connector: value }),
      UpdatedLabel: ({ value }) => $.evolve({ label: value }),
      UpdatedApiKey: ({ value }) => $.evolve({ apiKey: value }),
      UpdatedWebhookSecret: ({ value }) => $.evolve({ webhookSecret: value }),
      // The API takes credentials as a free record. The console sends only
      // what the operator typed, so an update never blanks a stored secret.
      ClickedAddAccount: () => {
        const connector = decodeConnector($.model.connector)
        if (Option.isNone(connector)) {
          return $.evolve({ notice: "Pick a connector." })
        }
        const credentials = credentialsOf($.model)
        if (Object.keys(credentials).length === 0) {
          return $.evolve({ notice: "A connector account needs at least one credential." })
        }
        const account: ConnectorAccountCreateRequest = {
          connector: connector.value,
          credentials,
          ...($.model.label === "" ? undefined : { label: $.model.label })
        }
        return $.evolve({ notice: null, failure: null }).run(AddConnectorAccount.make({ account }))
      },
      CompletedAddAccount: () =>
        $.evolve({
          notice: "Provider account added.",
          apiKey: "",
          webhookSecret: "",
          label: ""
        }),
      FailedAddAccount: ({ failure }) => $.evolve({ failure }),
      ClickedTestAccount: ({ id }) => {
        const account = decodeAccountId(id)
        return Option.isNone(account)
          ? $.evolve({ notice: "That account id is not a connector account id." })
          : $.run(TestConnectorAccount.make({ id: account.value }))
      },
      CompletedTestAccount: ({ id, ok, latencyMs }) =>
        $.evolve({
          tests: (tests) => ({
            ...tests,
            [id]: ok ? `reachable · ${latencyMs} ms` : `test failed · ${latencyMs} ms`
          })
        }),
      FailedTestAccount: ({ id, failure }) =>
        $.evolve({ tests: (tests) => ({ ...tests, [id]: `failed · ${failure._tag}` }), failure }),
      ClickedSetAccountStatus: ({ id, status }) => {
        const account = decodeAccountId(id)
        return Option.isNone(account)
          ? $.evolve({ notice: "That account id is not a connector account id." })
          : $.run(SetConnectorAccountStatus.make({ id: account.value, status }))
      },
      CompletedSetAccountStatus: () => $.evolve({ notice: "Provider account updated." }),
      FailedSetAccountStatus: ({ failure }) => $.evolve({ failure })
    }),
  head: () => [Head.title("Connectors")],
  view: (h, model) => {
    const rates = new Map<string, number>()
    const volumes = new Map<string, number>()
    if (AsyncResult.isSuccess(h.queries.overview)) {
      for (const row of h.queries.overview.value.byConnector) {
        rates.set(row.connectorAccountId, row.authorizationRate)
        volumes.set(row.connectorAccountId, row.payments)
      }
    }

    return h.div.class("page").children(
      PageHead(h, {
        title: "Providers",
        hint: "One provider account per credential set. Test an account before enabling it, and disable it to take it out of routing."
      }),
      model.notice === null ? undefined : h.p.class("notice").attr("role", "status").children(model.notice),
      model.failure === null ? undefined : FailureBlock(h, model.failure),
      AsyncResult.matchWithError(h.queries.connectors, {
        onInitial: () => LoadingBlock(h, "Loading provider accounts…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) =>
          h.div.class("stack").children(
            Sheet(h, {
              title: `${formatCount(page.data.length)} accounts`,
              hint: "Status, routing volume and the last test result per account.",
              children:
                page.data.length === 0
                  ? EmptyBlock(h, "No connector accounts", "Add one below to route a payment.")
                  : h.table.class("table table-records").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Account"),
                          h.th.children("Provider"),
                          h.th.children("Status"),
                          h.th.class("num").children("Payments"),
                          h.th.class("num").children("Auth rate"),
                          h.th.children("Last test"),
                          h.th.children("Actions")
                        )
                      ),
                      h.tbody.children(
                        page.data.map((account) =>
                          h.tr.key(account.id).children(
                            h.td.attr("data-label", "Account").children(
                              h.div.children(
                                h.span.class("account-label").children(account.label ?? "unlabelled"),
                                h.span.class("hint").attr("title", account.id).children(shortId(account.id))
                              )
                            ),
                            h.td.attr("data-label", "Provider").children(account.connector),
                            h.td.attr("data-label", "Status").children(Badge(h, account.status, connectorTone[account.status])),
                            h.td.class("num").attr("data-label", "Payments").children(formatCount(volumes.get(account.id) ?? 0)),
                            h.td.class("num").attr("data-label", "Auth rate").children(
                              rates.has(account.id) ? formatRate(rates.get(account.id) ?? 0) : "—"
                            ),
                            h.td.attr("data-label", "Last test").children(
                              model.tests[account.id] ?? `never · created ${formatMoment(account.createdAt)}`
                            ),
                            h.td.attr("data-label", "Actions").children(
                              h.div.class("row-actions").children(
                                h.button
                                  .attr("type", "button")
                                  .attr("aria-label", `Test ${account.label ?? account.id}`)
                                  .on("click", ConnectorsPageMessage.ClickedTestAccount({ id: account.id }))
                                  .children("Test"),
                                h.button
                                  .attr("type", "button")
                                  .attr("aria-label", `Set ${account.label ?? account.id} ${account.status === "enabled" ? "disabled" : "enabled"}`)
                                  .on(
                                    "click",
                                    ConnectorsPageMessage.ClickedSetAccountStatus({
                                      id: account.id,
                                      status: account.status === "enabled" ? "disabled" : "enabled"
                                    })
                                  )
                                  .children(account.status === "enabled" ? "Disable" : "Enable")
                              )
                            )
                          )
                        )
                      )
                    )
            }),
            Sheet(h, {
              title: "What this page can prove",
              hint: "Methods, currencies and capture modes live with each provider integration. Until the API exposes them, these are the facts it can prove per account.",
              children: h.div.class("columns").children(
                h.div.class("stack").children(
                  h.p.class("hint").children(
                    "This console shows what the API knows today. Routing rules are the only place an account's reach is stated."
                  ),
                  h.p.class("hint").children(
                    "A provider test proves reachability without moving money. Disable an account to take it out of routing."
                  )
                ),
                h.div.children(
                  h.table.class("table table-records").children(
                    h.thead.children(h.tr.children(h.th.children("Fact"), h.th.children("Comes from"))),
                    h.tbody.children(
                      h.tr.children(
                        h.td.attr("data-label", "Fact").children("Account status"),
                        h.td.attr("data-label", "Comes from").children("Provider accounts")
                      ),
                      h.tr.children(
                        h.td.attr("data-label", "Fact").children("Payments routed"),
                        h.td.attr("data-label", "Comes from").children("Analytics")
                      ),
                      h.tr.children(
                        h.td.attr("data-label", "Fact").children("Authorization rate"),
                        h.td.attr("data-label", "Comes from").children("Analytics")
                      ),
                      h.tr.children(
                        h.td.attr("data-label", "Fact").children("Reachability"),
                        h.td.attr("data-label", "Comes from").children("Account test")
                      )
                    )
                  )
                )
              )
            }),
            h.div.attr("id", "add-provider").children(Sheet(h, {
              title: "Add a provider account",
              hint: "Credentials go to the API only. The console keeps them in this form until it sends them.",
              children: h.div.class("form-row").children(
                h.label.class("field").children(
                  h.span.children("Provider"),
                  h.select
                    .attr("aria-label", "Provider")
                    .value(model.connector)
                    .on("change", ({ value }) => ConnectorsPageMessage.PickedConnector({ value }))
                    .children(
                      connectorNames.map((name) =>
                        h.option.key(name).attr("value", name).children(name)
                      )
                    )
                ),
                h.label.class("field").children(
                  h.span.children("Label"),
                  h.input
                    .attr("aria-label", "Account label")
                    .attr("type", "text")
                    .value(model.label)
                    .on("input", ({ value }) => ConnectorsPageMessage.UpdatedLabel({ value }))
                ),
                h.label.class("field").children(
                  h.span.children("API key"),
                  h.input
                    .attr("aria-label", "API key")
                    .attr("type", "password")
                    .attr("autocomplete", "off")
                    .value(model.apiKey)
                    .on("input", ({ value }) => ConnectorsPageMessage.UpdatedApiKey({ value }))
                ),
                h.label.class("field").children(
                  h.span.children("Webhook secret"),
                  h.input
                    .attr("aria-label", "Webhook secret")
                    .attr("type", "password")
                    .attr("autocomplete", "off")
                    .value(model.webhookSecret)
                    .on("input", ({ value }) => ConnectorsPageMessage.UpdatedWebhookSecret({ value }))
                ),
                h.button
                  .class("btn btn-primary")
                  .attr("type", "button")
                  .on("click", ConnectorsPageMessage.ClickedAddAccount())
                  .children("Add account")
              )
            }))
          )
      })
    )
  }
})

export const ConnectorsPage = ConnectorsPageNoDeps.pipe(
  Component.provide([
    ListConnectors.layer,
    GetOverview.layer,
    AddConnectorAccount.layer,
    TestConnectorAccount.layer,
    SetConnectorAccountStatus.layer
  ])
)
