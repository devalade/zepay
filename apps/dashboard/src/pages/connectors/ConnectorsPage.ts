import { ConnectorAccountId, CurrencyCode, FeeSchedule, currencyCodes, fromMinor, toMinor } from "@zepay/domain"
import type { FeeSchedule as FeeScheduleType } from "@zepay/domain"
import { ConnectorAccountCreateRequest, ConnectorName } from "@zepay/api-spec"
import type { ConnectorAccount } from "@zepay/api-spec"
import { credentialFieldsOf, definitionOf, definitions, hasSandboxSwitch } from "@zepay/connectors"
import type { ConnectorDefinition } from "@zepay/connectors"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Badge,
  BrandMark,
  Button,
  Drawer,
  EmptyState,
  Facts,
  IconButton,
  IdChip,
  MethodIcon,
  SecretField,
  SelectField,
  Switch,
  TextField,
  countLabel,
  currencyItemsOf
} from "@zepay/ui"
import type { Tone } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { paymentMethodIconFor } from "#components/PaymentMethodIcon"
import { formatCount, formatRate } from "#domain/money"
import { connectorTone } from "#domain/tone"
import { ConnectorsTag } from "#domain/tags"
import { GetOverview } from "#queries/analytics"
import { ListConnectors } from "#queries/connectors"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export const ConnectorsPageMessage = UiSchema.TaggedEnum({
  OpenedProvider: { value: Schema.String },
  ClosedProvider: {},
  SettledProvider: {},
  OpenedAccountForm: {},
  ClosedAccountForm: {},
  UpdatedLabel: { value: Schema.String },
  UpdatedCredential: { name: Schema.String, value: Schema.String },
  ToggledSandbox: { checked: Schema.Boolean },
  ClickedAddAccount: {},
  CompletedAddAccount: {},
  FailedAddAccount: { failure: ZepayFailure },
  ClickedTestAccount: { id: Schema.String },
  CompletedTestAccount: { id: Schema.String, ok: Schema.Boolean, latencyMs: Schema.Int },
  FailedTestAccount: { id: Schema.String, failure: ZepayFailure },
  ClickedSetAccountStatus: { id: Schema.String, status: Schema.Literals(["enabled", "disabled"]) },
  CompletedSetAccountStatus: {},
  FailedSetAccountStatus: { failure: ZepayFailure },
  ToggledFeeForm: { id: Schema.String },
  UpdatedFeeRate: { value: Schema.String },
  UpdatedFeeFixed: { value: Schema.String },
  UpdatedFeeCap: { value: Schema.String },
  UpdatedFeeCurrency: { value: Schema.String },
  ClickedSaveFee: { id: Schema.String },
  CompletedSaveFee: {},
  FailedSaveFee: { failure: ZepayFailure }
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

export class SaveConnectorFeeSchedule extends Command.Service<SaveConnectorFeeSchedule>()(
  "dashboard/SaveConnectorFeeSchedule",
  {
    args: { id: ConnectorAccountId, feeSchedule: FeeSchedule },
    success: ConnectorsPageMessage,
    invalidates: () => [ConnectorsTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id, feeSchedule }) =>
        zepay.connectorAccounts.update(id, { feeSchedule }).pipe(
          Effect.match({
            onSuccess: () => ConnectorsPageMessage.CompletedSaveFee(),
            onFailure: (failure) => ConnectorsPageMessage.FailedSaveFee({ failure })
          })
        )
    })
  )
}

const toBasisPoints = (text: string): number | undefined => {
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/u.exec(text.trim())
  if (match === null) {
    return undefined
  }
  const whole = Number(match[1])
  const fraction = (match[2] ?? "").padEnd(2, "0")
  const basisPoints = whole * 100 + Number(fraction)
  return basisPoints > 10_000 ? undefined : basisPoints
}

type ConnectorCredentials = ConnectorAccountCreateRequest["credentials"]

type CredentialsResult =
  | { readonly _tag: "ok"; readonly credentials: ConnectorCredentials }
  | { readonly _tag: "missing"; readonly label: string }

const credentialsOf = (
  definition: ConnectorDefinition,
  values: Readonly<Record<string, string>>,
  sandbox: boolean
): CredentialsResult => {
  const credentials: { [key: string]: string } = {}
  for (const field of credentialFieldsOf(definition)) {
    const value = values[field.name] ?? ""
    if (value === "") {
      if (!field.optional) {
        return { _tag: "missing", label: field.label }
      }
    } else {
      credentials[field.name] = value
    }
  }
  if (sandbox && definition.sandboxBaseUrl !== undefined) {
    credentials.baseUrl = definition.sandboxBaseUrl
  }
  return { _tag: "ok", credentials }
}

type ProviderStatus = "connected" | "disabled" | "not_connected"

const statusOf = (accounts: ReadonlyArray<ConnectorAccount>): ProviderStatus =>
  accounts.length === 0
    ? "not_connected"
    : accounts.some((account) => account.status === "enabled")
      ? "connected"
      : "disabled"

const statusLabel: Record<ProviderStatus, string> = {
  connected: "Connected",
  disabled: "Disabled",
  not_connected: "Not connected"
}

const statusTone: Record<ProviderStatus, Tone> = {
  connected: "ok",
  disabled: "warn",
  not_connected: "neutral"
}

const statusOrder: Record<ProviderStatus, number> = {
  connected: 0,
  disabled: 1,
  not_connected: 2
}

const scopeOf = (definition: ConnectorDefinition): string => {
  const codes = definition.capabilities.currencies
  if (codes.length > 0) {
    const shown = codes.slice(0, 4).join(" · ")
    return codes.length > 4 ? `${shown} +${codes.length - 4}` : shown
  }
  return definition.capabilities.countries.join(" · ")
}

const decodeConnector = Schema.decodeUnknownOption(ConnectorName)
const decodeAccountId = Schema.decodeUnknownOption(ConnectorAccountId)
const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)

export const ConnectorsPageNoDeps = Html.component({
  name: "ConnectorsPage",
  props: Schema.Struct({ mode: Schema.Literals(["test", "live"]) }),
  model: Schema.Struct({
    provider: Schema.NullOr(Schema.String),
    formOpen: Schema.Boolean,
    adding: Schema.Boolean,
    label: Schema.String,
    credentials: Schema.Record(Schema.String, Schema.String),
    sandbox: Schema.Boolean,
    tests: Schema.Record(Schema.String, Schema.String),
    feeAccount: Schema.NullOr(Schema.String),
    feeRate: Schema.String,
    feeFixed: Schema.String,
    feeCap: Schema.String,
    feeCurrency: Schema.String,
    notice: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(ZepayFailure)
  }),
  message: ConnectorsPageMessage,
  queries: {
    connectors: { query: ListConnectors, args: () => ({}) },
    overview: { query: GetOverview, args: () => ({}) }
  }
}).make({
  init: ($) => ({
    provider: null,
    formOpen: false,
    adding: false,
    label: "",
    credentials: {},
    sandbox: $.props.mode === "test",
    tests: {},
    feeAccount: null,
    feeRate: "0.00",
    feeFixed: "0",
    feeCap: "",
    feeCurrency: "NGN",
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    ConnectorsPageMessage.match(message, {
      OpenedProvider: ({ value }) => {
        const connector = decodeConnector(value)
        if (Option.isNone(connector) || definitionOf(value) === undefined) {
          return $.evolve({ notice: "Choose a provider." })
        }
        const page = $.queries.connectors
        const accounts = AsyncResult.isSuccess(page)
          ? page.value.data.filter((account) => account.connector === value)
          : []
        return $.evolve({
          provider: value,
          formOpen: accounts.length === 0,
          label: "",
          credentials: {},
          sandbox: $.props.mode === "test",
          feeAccount: null,
          notice: null,
          failure: null
        })
      },
      ClosedProvider: () =>
        $.evolve({
          provider: null,
          formOpen: false,
          feeAccount: null,
          label: "",
          credentials: {},
          notice: null,
          failure: null
        }),
      SettledProvider: () => $.model,
      OpenedAccountForm: () =>
        $.evolve({
          formOpen: true,
          label: "",
          credentials: {},
          sandbox: $.props.mode === "test",
          feeAccount: null,
          notice: null,
          failure: null
        }),
      ClosedAccountForm: () =>
        $.evolve({ formOpen: false, label: "", credentials: {}, notice: null, failure: null }),
      UpdatedLabel: ({ value }) => $.evolve({ label: value }),
      UpdatedCredential: ({ name, value }) =>
        $.evolve({ credentials: (credentials) => ({ ...credentials, [name]: value }) }),
      ToggledSandbox: ({ checked }) => $.evolve({ sandbox: checked }),
      // The API takes credentials as a free record. The console sends only
      // what the operator typed, so an update never blanks a stored secret.
      ClickedAddAccount: () => {
        if ($.model.adding) {
          return $.model
        }
        if ($.model.provider === null) {
          return $.evolve({ notice: "Choose a provider." })
        }
        const connector = decodeConnector($.model.provider)
        if (Option.isNone(connector)) {
          return $.evolve({ notice: "Choose a provider." })
        }
        const definition = definitionOf(connector.value)
        if (definition === undefined) {
          return $.evolve({ notice: "Choose a provider." })
        }
        const result = credentialsOf(definition, $.model.credentials, $.model.sandbox)
        if (result._tag === "missing") {
          return $.evolve({ notice: `Enter the ${result.label}.` })
        }
        const account: ConnectorAccountCreateRequest = {
          connector: connector.value,
          credentials: result.credentials,
          ...($.model.label === "" ? undefined : { label: $.model.label })
        }
        return $.evolve({ adding: true, notice: null, failure: null }).run(AddConnectorAccount.make({ account }))
      },
      CompletedAddAccount: () =>
        $.evolve({
          adding: false,
          notice: "Provider account added.",
          formOpen: false,
          credentials: {},
          label: ""
        }),
      FailedAddAccount: ({ failure }) => $.evolve({ adding: false, failure }),
      ClickedTestAccount: ({ id }) => {
        const account = decodeAccountId(id)
        return Option.isNone(account)
          ? $.evolve({ notice: "That account could not be read." })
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
        $.evolve({ tests: (tests) => ({ ...tests, [id]: "Test failed" }), failure }),
      ClickedSetAccountStatus: ({ id, status }) => {
        const account = decodeAccountId(id)
        return Option.isNone(account)
          ? $.evolve({ notice: "That account could not be read." })
          : $.run(SetConnectorAccountStatus.make({ id: account.value, status }))
      },
      CompletedSetAccountStatus: () => $.evolve({ notice: "Provider account updated." }),
      FailedSetAccountStatus: ({ failure }) => $.evolve({ failure }),
      ToggledFeeForm: ({ id }) => {
        if ($.model.feeAccount === id) {
          return $.evolve({ feeAccount: null })
        }
        const page = $.queries.connectors
        const account = AsyncResult.isSuccess(page)
          ? page.value.data.find((candidate) => candidate.id === id)
          : undefined
        const schedule = account?.feeSchedule
        const currency = schedule?.fixed.at(0)?.currency ?? schedule?.cap.at(0)?.currency ?? "NGN"
        const fixed = schedule?.fixed.find((entry) => entry.currency === currency)?.amount
        const cap = schedule?.cap.find((entry) => entry.currency === currency)?.amount
        return $.evolve({
          feeAccount: id,
          feeCurrency: currency,
          feeRate: schedule === undefined ? "0.00" : (schedule.basisPoints / 100).toFixed(2),
          feeFixed: fixed === undefined ? "0" : fromMinor(fixed, currency),
          feeCap: cap === undefined ? "" : fromMinor(cap, currency)
        })
      },
      UpdatedFeeRate: ({ value }) => $.evolve({ feeRate: value }),
      UpdatedFeeFixed: ({ value }) => $.evolve({ feeFixed: value }),
      UpdatedFeeCap: ({ value }) => $.evolve({ feeCap: value }),
      UpdatedFeeCurrency: ({ value }) => $.evolve({ feeCurrency: value }),
      ClickedSaveFee: ({ id }) => {
        const account = decodeAccountId(id)
        const currency = decodeCurrency($.model.feeCurrency)
        const basisPoints = toBasisPoints($.model.feeRate)
        if (Option.isNone(account) || Option.isNone(currency) || basisPoints === undefined) {
          return $.evolve({ notice: "Enter a fee rate between 0 and 100 percent." })
        }
        const fixed = $.model.feeFixed.trim() === "" ? Option.some(0n) : toMinor($.model.feeFixed, currency.value)
        const cap = $.model.feeCap.trim() === ""
          ? Option.some(0n)
          : toMinor($.model.feeCap, currency.value)
        if (Option.isNone(fixed) || Option.isNone(cap)) {
          return $.evolve({ notice: "That amount is not valid for this currency." })
        }
        const feeSchedule: FeeScheduleType = {
          basisPoints,
          fixed: fixed.value > 0n ? [{ currency: currency.value, amount: fixed.value }] : [],
          cap: cap.value > 0n ? [{ currency: currency.value, amount: cap.value }] : []
        }
        return $.evolve({ notice: null, failure: null }).run(
          SaveConnectorFeeSchedule.make({ id: account.value, feeSchedule })
        )
      },
      CompletedSaveFee: () => $.evolve({ notice: "Fee schedule saved.", feeAccount: null }),
      FailedSaveFee: ({ failure }) => $.evolve({ failure })
    }),
  head: () => [Head.title("Providers")],
  view: (h, model) => {
    const definition = model.provider === null ? undefined : definitionOf(model.provider)
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []
    const rates = new Map<string, number>()
    const volumes = new Map<string, number>()
    if (AsyncResult.isSuccess(h.queries.overview)) {
      for (const row of h.queries.overview.value.byConnector) {
        rates.set(row.connectorAccountId, row.authorizationRate)
        volumes.set(row.connectorAccountId, row.payments)
      }
    }

    const cards = definitions
      .map((provider) => ({
        provider,
        accounts: accounts.filter((account) => account.connector === provider.kind)
      }))
      .map((entry) => ({ ...entry, status: statusOf(entry.accounts) }))
      .sort((left, right) => statusOrder[left.status] - statusOrder[right.status])
      .map(({ provider, accounts: providerAccounts, status }) =>
        h.button
          .key(provider.kind)
          .class("provider-card")
          .attr("type", "button")
          .attr("aria-label", `${provider.label}, ${statusLabel[status]}`)
          .on("click", ConnectorsPageMessage.OpenedProvider({ value: provider.kind }))
          .children(
            h.span.class("provider-card-head").children(
              BrandMark(h, { brand: provider.logo, name: provider.label, size: 32 }),
              h.span.class("provider-card-copy").children(
                h.span.class("provider-card-name").children(provider.label),
                h.span.class("provider-card-scope").children(scopeOf(provider))
              )
            ),
            h.span.class("provider-card-foot").children(
              h.span.class("provider-card-methods").children(
                provider.capabilities.methods.map((method) =>
                  MethodIcon(h, { icon: paymentMethodIconFor(method), tone: "neutral" })
                )
              ),
              h.span.class("provider-card-status").children(
                Badge(h, statusLabel[status], statusTone[status]),
                status === "connected"
                  ? h.span.class("provider-card-count").children(countLabel(providerAccounts.length, "account"))
                  : undefined
              )
            )
          )
      )

    const feeForm = (account: ConnectorAccount) =>
      h.div.class("ds-form").children(
        h.p.class("ds-inline-meta").children(
          `What ${account.label ?? definition?.label ?? "this account"} charges. Reported fees always win; this schedule only fills the gap.`
        ),
        h.div.class("ds-form-row").children(
          SelectField(h, {
            key: "fee-currency",
            props: {
              name: "fee-currency",
              label: "Currency",
              value: model.feeCurrency,
              placeholder: "XOF",
              hint: "",
              invalid: "",
              compact: false,
              disabled: false,
              hideLabel: false,
              items: currencyItemsOf(currencyCodes)
            },
            onEmit: ({ value }) => ConnectorsPageMessage.UpdatedFeeCurrency({ value })
          }),
          TextField(h, {
            name: "fee-rate",
            label: "Rate (%)",
            value: model.feeRate,
            placeholder: "1.50",
            mono: true,
            onInput: (value) => ConnectorsPageMessage.UpdatedFeeRate({ value })
          }),
          TextField(h, {
            name: "fee-fixed",
            label: "Fixed amount",
            value: model.feeFixed,
            placeholder: "0",
            mono: true,
            onInput: (value) => ConnectorsPageMessage.UpdatedFeeFixed({ value })
          }),
          TextField(h, {
            name: "fee-cap",
            label: "Cap",
            value: model.feeCap,
            placeholder: "No cap",
            optional: true,
            mono: true,
            onInput: (value) => ConnectorsPageMessage.UpdatedFeeCap({ value })
          })
        ),
        h.div.class("ds-form-actions").children(
          IconButton(h, {
            icon: "check",
            label: "Save fee schedule",
            tooltip: "Save this fee schedule"
          }).on("click", ConnectorsPageMessage.ClickedSaveFee({ id: account.id }))
        )
      )

    const accountRow = (account: ConnectorAccount) =>
      h.article.key(account.id).class("provider-account").children(
        h.div.class("provider-account-head").children(
          h.div.class("provider-account-copy").children(
            h.span.class("ds-cell-title").children(account.label ?? "Unlabelled"),
            IdChip(h, { key: account.id, props: { value: account.id, href: "" } })
          ),
          Badge(h, account.status, connectorTone[account.status]),
          h.div.class("provider-account-actions").children(
            IconButton(h, {
              icon: "coins",
              label: `Fee schedule for ${account.label ?? account.connector}`,
              tooltip: "Fee schedule",
              variant: model.feeAccount === account.id ? "soft" : "ghost"
            }).on("click", ConnectorsPageMessage.ToggledFeeForm({ id: account.id })),
            IconButton(h, {
              icon: "activity",
              label: `Test ${account.label ?? account.id}`,
              tooltip: "Test this account",
              variant: "ghost"
            }).on("click", ConnectorsPageMessage.ClickedTestAccount({ id: account.id })),
            IconButton(h, {
              icon: account.status === "enabled" ? "close" : "check",
              label: account.status === "enabled" ? "Disable" : "Enable",
              tooltip: account.status === "enabled" ? "Disable this account" : "Enable this account",
              variant: account.status === "enabled" ? "ghost" : "soft"
            }).on(
              "click",
              ConnectorsPageMessage.ClickedSetAccountStatus({
                id: account.id,
                status: account.status === "enabled" ? "disabled" : "enabled"
              })
            )
          )
        ),
        Facts(h, [
          ["Payments", formatCount(volumes.get(account.id) ?? 0)],
          ["Approval rate", rates.has(account.id) ? formatRate(rates.get(account.id) ?? 0) : "—"],
          ["Last test", model.tests[account.id] ?? "Never tested"]
        ]),
        model.feeAccount === account.id ? feeForm(account) : undefined
      )

    const accountForm = (provider: ConnectorDefinition) => {
      const fields = credentialFieldsOf(provider)
      return h.div.class("ds-form").children(
        TextField(h, {
          name: "label",
          label: "Label",
          value: model.label,
          placeholder: `${provider.label} · Main account`,
          optional: true,
          onInput: (value) => ConnectorsPageMessage.UpdatedLabel({ value })
        }),
        hasSandboxSwitch(provider)
          ? Switch(h, {
            key: "sandbox",
            props: {
              name: "sandbox",
              label: "Sandbox account",
              checked: model.sandbox
            },
            onEmit: ({ checked }) => ConnectorsPageMessage.ToggledSandbox({ checked })
          })
          : undefined,
        h.div.class("ds-form-row").children(
          fields.map((field) => {
            const key = field.key ?? field.name
            const value = model.credentials[field.name] ?? ""
            return field.secret
              ? SecretField(h, {
                key,
                props: {
                  name: key,
                  label: field.label,
                  value,
                  hint: "",
                  invalid: "",
                  placeholder: field.placeholder,
                  autoComplete: "off"
                },
                onEmit: ({ value: next }) =>
                  ConnectorsPageMessage.UpdatedCredential({ name: field.name, value: next })
              })
              : TextField(h, {
                name: key,
                label: field.label,
                value,
                placeholder: field.placeholder,
                optional: field.optional,
                onInput: (next) =>
                  ConnectorsPageMessage.UpdatedCredential({ name: field.name, value: next })
              })
          })
        ),
        h.div.class("ds-form-actions").children(
          Button(h, {
            label: "Add account",
            variant: "primary",
            icon: "plus",
            loading: model.adding,
            disabled: model.adding
          }).on("click", ConnectorsPageMessage.ClickedAddAccount()),
          IconButton(h, {
            icon: "close",
            label: "Cancel",
            tooltip: "Cancel this account",
            variant: "ghost"
          }).on("click", ConnectorsPageMessage.ClosedAccountForm())
        )
      )
    }

    const providerAccounts = definition === undefined
      ? []
      : accounts.filter((account) => account.connector === definition.kind)

    const sheetBody = definition === undefined
      ? undefined
      : model.formOpen
        ? accountForm(definition)
        : providerAccounts.length === 0
          ? EmptyState(h, {
            title: "No accounts yet",
            hint: `Add one to route payments through ${definition.label}.`,
            icon: "providers",
            action: Button(h, { label: "Add account", icon: "plus", variant: "primary" }).on(
              "click",
              ConnectorsPageMessage.OpenedAccountForm()
            )
          })
          : h.div.class("stack").children(
            h.div.class("provider-sheet-head").children(
              h.h3.class("sheet-section-title").children(countLabel(providerAccounts.length, "account")),
              IconButton(h, {
                icon: "plus",
                label: "Add account",
                tooltip: "Add an account",
                variant: "soft"
              }).on(
                "click",
                ConnectorsPageMessage.OpenedAccountForm()
              )
            ),
            h.div.class("provider-accounts").children(providerAccounts.map(accountRow))
          )

    return h.div.class("page").children(
      model.notice === null ? undefined : h.p.class("ds-notice").attr("role", "status").children(model.notice),
      model.failure === null ? undefined : FailureBlock(h, model.failure),
      AsyncResult.matchWithError(h.queries.connectors, {
        onInitial: () => LoadingBlock(h, "Loading providers…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: () => h.div.class("provider-grid").children(cards)
      }),
      definition === undefined
        ? undefined
        : Drawer(h, {
          key: definition.kind,
          open: true,
          title: definition.label,
          onClose: () => ConnectorsPageMessage.ClosedProvider(),
          onOpen: () => ConnectorsPageMessage.SettledProvider(),
          onSettled: () => ConnectorsPageMessage.SettledProvider(),
          body: sheetBody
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
    SetConnectorAccountStatus.layer,
    SaveConnectorFeeSchedule.layer
  ])
)
