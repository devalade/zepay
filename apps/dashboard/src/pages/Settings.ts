import {
  CurrencyCode,
  FraudRules,
  currencyCodes,
  defaultFraudRules,
  fromMinor,
  toMinor
} from "@zepay/domain"
import type { FraudRules as FraudRulesType } from "@zepay/domain"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Button,
  Checkbox,
  ConfirmDialog,
  countLabel,
  Drawer,
  Facts,
  IconButton,
  MoneyField,
  NumberField,
  Section,
  SelectField,
  TextField,
  Toast,
  currencyItemsOf
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { formatMoney } from "#domain/money"
import { FraudTag } from "#domain/tags"
import { GetFraudRules } from "#queries/fraud"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)

const currencyItems = currencyItemsOf(currencyCodes)

const listOf = (text: string): ReadonlyArray<string> =>
  text
    .split(/[,\n]/u)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")

const joined = (values: ReadonlyArray<string>): string => values.join(", ")

const ThresholdDraft = Schema.Struct({ currency: CurrencyCode, amount: Schema.String })

const ToastNotice = Schema.Struct({ id: Schema.Int, text: Schema.String })

export const SettingsMessage = UiSchema.TaggedEnum({
  OpenedEdit: {},
  RequestedCloseEdit: {},
  CancelledDiscard: {},
  ConfirmedDiscard: {},
  SettledEdit: {},
  UpdatedReviewAt: { value: Schema.String },
  UpdatedBlockAt: { value: Schema.String },
  ToggledAmount: { checked: Schema.Boolean },
  ToggledVelocity: { checked: Schema.Boolean },
  ToggledCountry: { checked: Schema.Boolean },
  ToggledBlocklist: { checked: Schema.Boolean },
  UpdatedHourlyLimit: { value: Schema.String },
  UpdatedDailyLimit: { value: Schema.String },
  UpdatedCardTokens: { value: Schema.String },
  UpdatedPhones: { value: Schema.String },
  UpdatedEmails: { value: Schema.String },
  UpdatedIps: { value: Schema.String },
  UpdatedCountries: { value: Schema.String },
  PickedThresholdCurrency: { value: Schema.String },
  UpdatedThresholdAmount: { value: Schema.String },
  ClickedAddThreshold: {},
  ClickedRemoveThreshold: { currency: CurrencyCode },
  ClickedSave: {},
  CompletedSave: { rules: FraudRules },
  FailedSave: { failure: ZepayFailure }
})

export type SettingsMessage = typeof SettingsMessage.Type

export class SaveFraudRules extends Command.Service<SaveFraudRules>()("dashboard/SaveFraudRules", {
  args: { rules: FraudRules },
  success: SettingsMessage,
  invalidates: () => [FraudTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ rules }) =>
        zepay.fraud.put(rules).pipe(
          Effect.match({
            onSuccess: (saved) => SettingsMessage.CompletedSave({ rules: saved }),
            onFailure: (failure) => SettingsMessage.FailedSave({ failure })
          })
        )
    })
  )
}

const SettingsModel = Schema.Struct({
  sheetOpen: Schema.Boolean,
  confirmClose: Schema.Boolean,
  dirty: Schema.Boolean,
  saving: Schema.Boolean,
  reviewAt: Schema.String,
  blockAt: Schema.String,
  amountEnabled: Schema.Boolean,
  velocityEnabled: Schema.Boolean,
  countryEnabled: Schema.Boolean,
  blocklistEnabled: Schema.Boolean,
  hourlyLimit: Schema.String,
  dailyLimit: Schema.String,
  cardTokens: Schema.String,
  phones: Schema.String,
  emails: Schema.String,
  ips: Schema.String,
  countries: Schema.String,
  thresholdCurrency: CurrencyCode,
  thresholdAmount: Schema.String,
  thresholds: Schema.Array(ThresholdDraft),
  toast: Schema.NullOr(ToastNotice),
  problem: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(ZepayFailure)
})

type SettingsModel = typeof SettingsModel.Type
type ToastNotice = typeof ToastNotice.Type

const seeded = (
  rules: FraudRulesType,
  toast: ToastNotice | null,
  sheetOpen: boolean,
  dirty: boolean
): SettingsModel => ({
  sheetOpen,
  confirmClose: false,
  dirty,
  saving: false,
  reviewAt: String(rules.reviewAt),
  blockAt: String(rules.blockAt),
  amountEnabled: rules.amount.enabled,
  velocityEnabled: rules.velocity.enabled,
  countryEnabled: rules.country.enabled,
  blocklistEnabled: rules.blocklist.enabled,
  hourlyLimit: String(rules.velocity.hourlyLimit),
  dailyLimit: String(rules.velocity.dailyLimit),
  cardTokens: joined(rules.blocklist.cardTokens),
  phones: joined(rules.blocklist.phones),
  emails: joined(rules.blocklist.emails),
  ips: joined(rules.blocklist.ips),
  countries: joined(rules.blocklist.countries),
  thresholdCurrency: rules.amount.thresholds[0]?.currency ?? "NGN",
  thresholdAmount: "",
  thresholds: rules.amount.thresholds.map((entry) => ({
    currency: entry.currency,
    amount: fromMinor(entry.amount, entry.currency)
  })),
  toast,
  problem: null,
  failure: null
})

const thresholdsOf = (
  rows: ReadonlyArray<typeof ThresholdDraft.Type>
): Option.Option<ReadonlyArray<{ readonly currency: CurrencyCode; readonly amount: bigint }>> => {
  const parsed = rows.map((row) =>
    Option.map(toMinor(row.amount, row.currency), (amount) => ({ currency: row.currency, amount }))
  )
  if (parsed.some((entry) => Option.isNone(entry) || (Option.isSome(entry) && entry.value.amount <= 0n))) {
    return Option.none()
  }
  return Option.some(
    parsed.flatMap((entry) => (Option.isSome(entry) ? [entry.value] : []))
  )
}

const rulesOf = (
  model: SettingsModel,
  thresholds: ReadonlyArray<{ readonly currency: CurrencyCode; readonly amount: bigint }>
): FraudRulesType | undefined => {
  const reviewAt = Number.parseInt(model.reviewAt, 10)
  const blockAt = Number.parseInt(model.blockAt, 10)
  const hourlyLimit = Number.parseInt(model.hourlyLimit, 10)
  const dailyLimit = Number.parseInt(model.dailyLimit, 10)
  if (
    !Number.isInteger(reviewAt) ||
    !Number.isInteger(blockAt) ||
    reviewAt < 0 ||
    blockAt > 100 ||
    blockAt < reviewAt ||
    !Number.isInteger(hourlyLimit) ||
    hourlyLimit < 1 ||
    !Number.isInteger(dailyLimit) ||
    dailyLimit < 1
  ) {
    return undefined
  }
  return {
    reviewAt,
    blockAt,
    amount: { enabled: model.amountEnabled, thresholds },
    velocity: {
      enabled: model.velocityEnabled,
      hourlyLimit,
      dailyLimit
    },
    country: { enabled: model.countryEnabled },
    blocklist: {
      enabled: model.blocklistEnabled,
      cardTokens: listOf(model.cardTokens),
      phones: listOf(model.phones),
      emails: listOf(model.emails),
      ips: listOf(model.ips),
      countries: listOf(model.countries)
    }
  }
}

const thresholdText = (rules: FraudRulesType): string =>
  rules.amount.thresholds.length === 0
    ? "No amount threshold yet."
    : rules.amount.thresholds.map(formatMoney).join(" · ")

const draftThresholdText = (row: typeof ThresholdDraft.Type): string => {
  const amount = toMinor(row.amount, row.currency)
  return Option.isSome(amount)
    ? formatMoney({ currency: row.currency, amount: amount.value })
    : `${row.currency} ${row.amount}`
}

const enabledRules = (rules: FraudRulesType): string => {
  const names = [
    ...(rules.amount.enabled ? ["amount"] : []),
    ...(rules.velocity.enabled ? ["velocity"] : []),
    ...(rules.country.enabled ? ["country"] : []),
    ...(rules.blocklist.enabled ? ["blocklist"] : [])
  ]
  return names.length === 0 ? "None" : names.join(", ")
}

const blocklistText = (rules: FraudRulesType): string => {
  const blocklist = rules.blocklist
  return [
    blocklist.enabled ? "On" : "Off",
    countLabel(blocklist.cardTokens.length, "card"),
    countLabel(blocklist.phones.length, "phone"),
    countLabel(blocklist.emails.length, "email"),
    countLabel(blocklist.ips.length, "IP"),
    countLabel(blocklist.countries.length, "country", "countries")
  ].join(" · ")
}

const toastOf = (h: Html.H<SettingsMessage>, toast: ToastNotice | null) =>
  toast === null ? undefined : Toast(h, toast.text, { life: true }).key(String(toast.id))

export const SettingsView = Html.component({
  name: "SettingsPage",
  props: Schema.Struct({
    merchant: Schema.String,
    demo: Schema.Boolean,
    dataSource: Schema.String
  }),
  model: SettingsModel,
  message: SettingsMessage,
  queries: {
    fraud: { query: GetFraudRules, args: () => ({}) }
  }
}).make({
  init: () => seeded(defaultFraudRules, null, false, false),
  update: ($, message) =>
    SettingsMessage.match(message, {
      OpenedEdit: () => {
        const config = $.queries.fraud
        return AsyncResult.isSuccess(config)
          ? $.set(seeded(config.value, $.model.toast, true, false))
          : $.model
      },
      RequestedCloseEdit: () =>
        $.model.dirty
          ? $.evolve({ confirmClose: true })
          : $.evolve({ sheetOpen: false, confirmClose: false, problem: null, failure: null }),
      CancelledDiscard: () => $.evolve({ confirmClose: false }),
      ConfirmedDiscard: () =>
        $.evolve({ sheetOpen: false, confirmClose: false, problem: null, failure: null }),
      SettledEdit: () => $.model,
      UpdatedReviewAt: ({ value }) => $.evolve({ reviewAt: value, dirty: true, problem: null }),
      UpdatedBlockAt: ({ value }) => $.evolve({ blockAt: value, dirty: true, problem: null }),
      ToggledAmount: ({ checked }) => $.evolve({ amountEnabled: checked, dirty: true }),
      ToggledVelocity: ({ checked }) => $.evolve({ velocityEnabled: checked, dirty: true }),
      ToggledCountry: ({ checked }) => $.evolve({ countryEnabled: checked, dirty: true }),
      ToggledBlocklist: ({ checked }) => $.evolve({ blocklistEnabled: checked, dirty: true }),
      UpdatedHourlyLimit: ({ value }) => $.evolve({ hourlyLimit: value, dirty: true, problem: null }),
      UpdatedDailyLimit: ({ value }) => $.evolve({ dailyLimit: value, dirty: true, problem: null }),
      UpdatedCardTokens: ({ value }) => $.evolve({ cardTokens: value, dirty: true }),
      UpdatedPhones: ({ value }) => $.evolve({ phones: value, dirty: true }),
      UpdatedEmails: ({ value }) => $.evolve({ emails: value, dirty: true }),
      UpdatedIps: ({ value }) => $.evolve({ ips: value, dirty: true }),
      UpdatedCountries: ({ value }) => $.evolve({ countries: value, dirty: true }),
      PickedThresholdCurrency: ({ value }) => {
        const currency = decodeCurrency(value)
        return Option.isNone(currency) ? $.model : $.evolve({ thresholdCurrency: currency.value })
      },
      UpdatedThresholdAmount: ({ value }) => $.evolve({ thresholdAmount: value, problem: null }),
      ClickedAddThreshold: () => {
        const minor = toMinor($.model.thresholdAmount, $.model.thresholdCurrency)
        if (Option.isNone(minor) || minor.value <= 0n) {
          return $.evolve({ problem: "Enter an amount for this currency." })
        }
        const row = { currency: $.model.thresholdCurrency, amount: $.model.thresholdAmount.trim() }
        return $.evolve({
          problem: null,
          dirty: true,
          thresholdAmount: "",
          thresholds: [
            ...$.model.thresholds.filter((entry) => entry.currency !== row.currency),
            row
          ]
        })
      },
      ClickedRemoveThreshold: ({ currency }) =>
        $.evolve({
          dirty: true,
          thresholds: $.model.thresholds.filter((entry) => entry.currency !== currency)
        }),
      ClickedSave: () => {
        const config = $.queries.fraud
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ problem: "Fraud rules are still loading." })
        }
        if ($.model.saving) {
          return $.model
        }
        const thresholds = thresholdsOf($.model.thresholds)
        if (Option.isNone(thresholds)) {
          return $.evolve({ problem: "Enter an amount for every threshold." })
        }
        const rules = rulesOf($.model, thresholds.value)
        if (rules === undefined) {
          return $.evolve({
            problem:
              "Set review and block scores from 0 to 100, with block at or above review, and limits above zero."
          })
        }
        return $.evolve({ problem: null, failure: null, saving: true }).run(
          SaveFraudRules.make({ rules })
        )
      },
      CompletedSave: ({ rules }) => {
        const toast = {
          id: ($.model.toast?.id ?? 0) + 1,
          text: "Fraud rules saved."
        }
        return $.set(seeded(rules, toast, false, false))
      },
      FailedSave: ({ failure }) => $.evolve({ saving: false, failure })
    }),
  head: () => [Head.title("Settings")],
  view: (h, model) =>
    h.div.class("page").children(
      toastOf(h, model.toast),
      Section(h, {
        title: "Session",
        children: h.div.class("settings-session").children(
          Facts(h, [
            ["Merchant", h.props.merchant],
            ["Data", h.props.dataSource]
          ]),
          h.props.demo
            ? h.p.class("ds-inline-meta").children("Sample data. Sign out to use your own key.")
            : undefined
        )
      }),
      AsyncResult.matchWithError(h.queries.fraud, {
        onInitial: () => LoadingBlock(h, "Loading fraud rules…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: config }) =>
          Section(h, {
            title: "Fraud rules",
            subtitle: "Every payment is scored before routing",
            actions: IconButton(h, {
              icon: "settingsSliders",
              label: "Edit fraud rules",
              tooltip: "Edit fraud rules"
            }).on("click", SettingsMessage.OpenedEdit()),
            children: Facts(h, [
              ["Review at score", String(config.reviewAt)],
              ["Block at score", String(config.blockAt)],
              ["Rules on", enabledRules(config)],
              [
                "Velocity",
                `${countLabel(config.velocity.hourlyLimit, "payment")} an hour · ${countLabel(config.velocity.dailyLimit, "payment")} a day`
              ],
              ["Amount thresholds", thresholdText(config)],
              ["Blocklist", blocklistText(config)]
            ])
          })
      }),
      model.sheetOpen
        ? Drawer(h, {
          key: "fraud-rules",
          open: true,
          title: "Fraud rules",
          subtitle: "Every payment is scored before routing",
          onClose: () => SettingsMessage.RequestedCloseEdit(),
          onOpen: () => SettingsMessage.SettledEdit(),
          onSettled: () => SettingsMessage.SettledEdit(),
          body: h.div.class("ds-form").children(
            model.failure === null ? undefined : FailureBlock(h, model.failure),
            model.problem === null
              ? undefined
              : h.p.class("ds-error").attr("role", "alert").children(model.problem),
            h.div.class("ds-form-row").children(
              NumberField(h, {
                key: "review-at",
                props: {
                  name: "fraud-review-at",
                  label: "Review at score",
                  value: model.reviewAt,
                  hint: "60 holds the capture for review.",
                  min: 0,
                  max: 100,
                  step: 1,
                  suffix: ""
                },
                onEmit: ({ value }) => SettingsMessage.UpdatedReviewAt({ value })
              }),
              NumberField(h, {
                key: "block-at",
                props: {
                  name: "fraud-block-at",
                  label: "Block at score",
                  value: model.blockAt,
                  hint: "85 fails the payment as blocked.",
                  min: 0,
                  max: 100,
                  step: 1,
                  suffix: ""
                },
                onEmit: ({ value }) => SettingsMessage.UpdatedBlockAt({ value })
              })
            ),
            h.div.class("ds-form-row fraud-rule-checks").children(
              Checkbox(h, {
                key: "amount-rule",
                props: {
                  label: "Amount above a threshold",
                  checked: model.amountEnabled,
                  name: "fraud-amount",
                  disabled: false
                },
                onEmit: ({ checked }) => SettingsMessage.ToggledAmount({ checked })
              }),
              Checkbox(h, {
                key: "velocity-rule",
                props: {
                  label: "Velocity per card, phone, email and IP",
                  checked: model.velocityEnabled,
                  name: "fraud-velocity",
                  disabled: false
                },
                onEmit: ({ checked }) => SettingsMessage.ToggledVelocity({ checked })
              }),
              Checkbox(h, {
                key: "country-rule",
                props: {
                  label: "Shopper country differs from the card or phone",
                  checked: model.countryEnabled,
                  name: "fraud-country",
                  disabled: false
                },
                onEmit: ({ checked }) => SettingsMessage.ToggledCountry({ checked })
              }),
              Checkbox(h, {
                key: "blocklist-rule",
                props: {
                  label: "Blocklist",
                  checked: model.blocklistEnabled,
                  name: "fraud-blocklist",
                  disabled: false
                },
                onEmit: ({ checked }) => SettingsMessage.ToggledBlocklist({ checked })
              })
            ),
            h.div.class("ds-form-row").children(
              NumberField(h, {
                key: "hourly-limit",
                props: {
                  name: "fraud-hourly-limit",
                  label: "More than, in an hour",
                  value: model.hourlyLimit,
                  hint: "",
                  min: 1,
                  max: 1000,
                  step: 1,
                  suffix: ""
                },
                onEmit: ({ value }) => SettingsMessage.UpdatedHourlyLimit({ value })
              }),
              NumberField(h, {
                key: "daily-limit",
                props: {
                  name: "fraud-daily-limit",
                  label: "More than, in a day",
                  value: model.dailyLimit,
                  hint: "",
                  min: 1,
                  max: 10_000,
                  step: 1,
                  suffix: ""
                },
                onEmit: ({ value }) => SettingsMessage.UpdatedDailyLimit({ value })
              })
            ),
            h.div.class("ds-form-row").children(
              SelectField(h, {
                key: "threshold-currency",
                props: {
                  name: "fraud-threshold-currency",
                  label: "Threshold currency",
                  value: model.thresholdCurrency,
                  placeholder: "NGN",
                  hint: "",
                  invalid: "",
                  compact: false,
                  disabled: false,
                  hideLabel: false,
                  items: currencyItems
                },
                onEmit: ({ value }) => SettingsMessage.PickedThresholdCurrency({ value })
              }),
              MoneyField(h, {
                name: "fraud-threshold-amount",
                label: "Amount threshold",
                currency: model.thresholdCurrency,
                value: model.thresholdAmount,
                hint: "A payment above this amount adds 60 points.",
                onInput: (value) => SettingsMessage.UpdatedThresholdAmount({ value })
              })
            ),
            h.div.class("ds-form-actions").children(
              IconButton(h, {
                icon: "plus",
                label: "Add threshold",
                tooltip: "Add an amount threshold",
                variant: "soft"
              }).on("click", SettingsMessage.ClickedAddThreshold())
            ),
            model.thresholds.length === 0
              ? h.p.class("ds-hint").children("No amount threshold yet.")
              : h.table.class("ds-table", "ds-table-sm").children(
                  h.thead.children(
                    h.tr.children(
                      h.th.children("Above"),
                      h.th.children("")
                    )
                  ),
                  h.tbody.children(
                    model.thresholds.map((entry) =>
                      h.tr.key(entry.currency).children(
                        h.td.children(draftThresholdText(entry)),
                        h.td.children(
                          h.div.class("ds-row-actions").children(
                            IconButton(h, {
                              label: `Remove the ${entry.currency} threshold`,
                              icon: "close",
                              tooltip: "Remove this threshold",
                              variant: "ghost"
                            }).on(
                              "click",
                              SettingsMessage.ClickedRemoveThreshold({ currency: entry.currency })
                            )
                          )
                        )
                      )
                    )
                  )
                ),
            h.div.class("ds-form-row").children(
              TextField(h, {
                name: "fraud-card-tokens",
                label: "Blocked card tokens",
                value: model.cardTokens,
                placeholder: "tok_…, tok_…",
                mono: true,
                onInput: (value) => SettingsMessage.UpdatedCardTokens({ value })
              }),
              TextField(h, {
                name: "fraud-phones",
                label: "Blocked phone numbers",
                value: model.phones,
                placeholder: "+229 97 00 00 00",
                mono: true,
                onInput: (value) => SettingsMessage.UpdatedPhones({ value })
              })
            ),
            h.div.class("ds-form-row").children(
              TextField(h, {
                name: "fraud-emails",
                label: "Blocked emails",
                value: model.emails,
                placeholder: "shopper@example.com",
                mono: true,
                onInput: (value) => SettingsMessage.UpdatedEmails({ value })
              }),
              TextField(h, {
                name: "fraud-ips",
                label: "Blocked IP addresses",
                value: model.ips,
                placeholder: "203.0.113.10",
                mono: true,
                onInput: (value) => SettingsMessage.UpdatedIps({ value })
              })
            ),
            TextField(h, {
              name: "fraud-countries",
              label: "Blocked countries",
              value: model.countries,
              placeholder: "NG, US",
              hint: "Two-letter country codes, separated by commas.",
              mono: true,
              maxLength: 120,
              onInput: (value) => SettingsMessage.UpdatedCountries({ value })
            })
          ),
          footer: [
            IconButton(h, {
              icon: "close",
              label: "Cancel",
              tooltip: "Close without saving",
              variant: "ghost"
            }).on("click", SettingsMessage.RequestedCloseEdit()),
            Button(h, {
              label: "Save fraud rules",
              icon: "check",
              variant: "primary",
              loading: model.saving
            }).on("click", SettingsMessage.ClickedSave())
          ]
        })
        : undefined,
      model.confirmClose
        ? ConfirmDialog(h, {
            key: "discard-fraud-rules",
            title: "Discard your changes?",
            body: "These fraud rules have edits you have not saved.",
            confirm: "Discard",
            onCancel: SettingsMessage.CancelledDiscard(),
            onConfirm: SettingsMessage.ConfirmedDiscard(),
            onSettled: SettingsMessage.SettledEdit()
          })
        : undefined
    )
})

export const SettingsPage = SettingsView.pipe(
  Component.provide([GetFraudRules.layer, SaveFraudRules.layer])
)
