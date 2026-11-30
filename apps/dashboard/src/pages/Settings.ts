import { CurrencyCode, FraudRules, currencyCodes, fromMinor, toMinor } from "@zepay/domain"
import type { FraudRules as FraudRulesType } from "@zepay/domain"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Button,
  Checkbox,
  Facts,
  IconButton,
  MoneyField,
  NumberField,
  Section,
  SelectField,
  TextField
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { FraudTag } from "#domain/tags"
import { GetFraudRules } from "#queries/fraud"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

const decodeCurrency = Schema.decodeUnknownOption(CurrencyCode)

const currencyItems = currencyCodes.map((currency) => ({ value: currency, label: currency }))

const listOf = (text: string): ReadonlyArray<string> =>
  text
    .split(/[,\n]/u)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")

const joined = (values: ReadonlyArray<string>): string => values.join(", ")

export const SettingsMessage = UiSchema.TaggedEnum({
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
  reviewAt: Schema.NullOr(Schema.String),
  blockAt: Schema.NullOr(Schema.String),
  amountEnabled: Schema.NullOr(Schema.Boolean),
  velocityEnabled: Schema.NullOr(Schema.Boolean),
  countryEnabled: Schema.NullOr(Schema.Boolean),
  blocklistEnabled: Schema.NullOr(Schema.Boolean),
  hourlyLimit: Schema.NullOr(Schema.String),
  dailyLimit: Schema.NullOr(Schema.String),
  cardTokens: Schema.NullOr(Schema.String),
  phones: Schema.NullOr(Schema.String),
  emails: Schema.NullOr(Schema.String),
  ips: Schema.NullOr(Schema.String),
  countries: Schema.NullOr(Schema.String),
  thresholdCurrency: CurrencyCode,
  thresholdAmount: Schema.String,
  notice: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(ZepayFailure)
})

type SettingsModel = typeof SettingsModel.Type

const rulesOf = (model: SettingsModel, config: FraudRulesType): FraudRulesType | undefined => {
  const reviewAt = Number.parseInt(model.reviewAt ?? String(config.reviewAt), 10)
  const blockAt = Number.parseInt(model.blockAt ?? String(config.blockAt), 10)
  const hourlyLimit = Number.parseInt(model.hourlyLimit ?? String(config.velocity.hourlyLimit), 10)
  const dailyLimit = Number.parseInt(model.dailyLimit ?? String(config.velocity.dailyLimit), 10)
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
    amount: { enabled: model.amountEnabled ?? config.amount.enabled, thresholds: config.amount.thresholds },
    velocity: {
      enabled: model.velocityEnabled ?? config.velocity.enabled,
      hourlyLimit,
      dailyLimit
    },
    country: { enabled: model.countryEnabled ?? config.country.enabled },
    blocklist: {
      enabled: model.blocklistEnabled ?? config.blocklist.enabled,
      cardTokens: listOf(model.cardTokens ?? joined(config.blocklist.cardTokens)),
      phones: listOf(model.phones ?? joined(config.blocklist.phones)),
      emails: listOf(model.emails ?? joined(config.blocklist.emails)),
      ips: listOf(model.ips ?? joined(config.blocklist.ips)),
      countries: listOf(model.countries ?? joined(config.blocklist.countries))
    }
  }
}

const thresholdText = (config: FraudRulesType): string =>
  config.amount.thresholds.length === 0
    ? "No amount threshold yet."
    : config.amount.thresholds
        .map((entry) => `${fromMinor(entry.amount, entry.currency)} ${entry.currency}`)
        .join(" · ")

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
  init: () => ({
    reviewAt: null,
    blockAt: null,
    amountEnabled: null,
    velocityEnabled: null,
    countryEnabled: null,
    blocklistEnabled: null,
    hourlyLimit: null,
    dailyLimit: null,
    cardTokens: null,
    phones: null,
    emails: null,
    ips: null,
    countries: null,
    thresholdCurrency: "NGN",
    thresholdAmount: "",
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    SettingsMessage.match(message, {
      UpdatedReviewAt: ({ value }) => $.evolve({ reviewAt: value }),
      UpdatedBlockAt: ({ value }) => $.evolve({ blockAt: value }),
      ToggledAmount: ({ checked }) => $.evolve({ amountEnabled: checked }),
      ToggledVelocity: ({ checked }) => $.evolve({ velocityEnabled: checked }),
      ToggledCountry: ({ checked }) => $.evolve({ countryEnabled: checked }),
      ToggledBlocklist: ({ checked }) => $.evolve({ blocklistEnabled: checked }),
      UpdatedHourlyLimit: ({ value }) => $.evolve({ hourlyLimit: value }),
      UpdatedDailyLimit: ({ value }) => $.evolve({ dailyLimit: value }),
      UpdatedCardTokens: ({ value }) => $.evolve({ cardTokens: value }),
      UpdatedPhones: ({ value }) => $.evolve({ phones: value }),
      UpdatedEmails: ({ value }) => $.evolve({ emails: value }),
      UpdatedIps: ({ value }) => $.evolve({ ips: value }),
      UpdatedCountries: ({ value }) => $.evolve({ countries: value }),
      PickedThresholdCurrency: ({ value }) => {
        const currency = decodeCurrency(value)
        return Option.isNone(currency) ? $.model : $.evolve({ thresholdCurrency: currency.value })
      },
      UpdatedThresholdAmount: ({ value }) => $.evolve({ thresholdAmount: value }),
      ClickedAddThreshold: () => {
        const config = $.queries.fraud
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "Fraud rules are still loading." })
        }
        const minor = toMinor($.model.thresholdAmount, $.model.thresholdCurrency)
        if (Option.isNone(minor) || minor.value <= 0n) {
          return $.evolve({ notice: "Enter an amount for this currency." })
        }
        const thresholds = [
          ...config.value.amount.thresholds.filter(
            (entry) => entry.currency !== $.model.thresholdCurrency
          ),
          { currency: $.model.thresholdCurrency, amount: minor.value }
        ]
        return $.evolve({ notice: null, failure: null, thresholdAmount: "" }).run(
          SaveFraudRules.make({
            rules: { ...config.value, amount: { ...config.value.amount, thresholds } }
          })
        )
      },
      ClickedRemoveThreshold: ({ currency }) => {
        const config = $.queries.fraud
        return AsyncResult.isSuccess(config)
          ? $.run(
              SaveFraudRules.make({
                rules: {
                  ...config.value,
                  amount: {
                    ...config.value.amount,
                    thresholds: config.value.amount.thresholds.filter(
                      (entry) => entry.currency !== currency
                    )
                  }
                }
              })
            )
          : $.model
      },
      ClickedSave: () => {
        const config = $.queries.fraud
        if (!AsyncResult.isSuccess(config)) {
          return $.evolve({ notice: "Fraud rules are still loading." })
        }
        const rules = rulesOf($.model, config.value)
        return rules === undefined
          ? $.evolve({
              notice: "Set thresholds from 0 to 100, with block at or above review, and limits above zero."
            })
          : $.evolve({ notice: null, failure: null }).run(SaveFraudRules.make({ rules }))
      },
      CompletedSave: ({ rules }) =>
        $.evolve({
          notice: "Fraud rules saved.",
          failure: null,
          reviewAt: String(rules.reviewAt),
          blockAt: String(rules.blockAt),
          hourlyLimit: String(rules.velocity.hourlyLimit),
          dailyLimit: String(rules.velocity.dailyLimit)
        }),
      FailedSave: ({ failure }) => $.evolve({ failure })
    }),
  head: () => [Head.title("Settings")],
  view: (h, model) =>
    h.div.class("page").children(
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
        onSuccess: ({ value: config }) => {
          const reviewAt = model.reviewAt ?? String(config.reviewAt)
          const blockAt = model.blockAt ?? String(config.blockAt)
          const hourlyLimit = model.hourlyLimit ?? String(config.velocity.hourlyLimit)
          const dailyLimit = model.dailyLimit ?? String(config.velocity.dailyLimit)
          return h.div.class("stack").children(
            model.notice === null
              ? undefined
              : h.p.class("ds-notice").attr("role", "status").children(model.notice),
            model.failure === null ? undefined : FailureBlock(h, model.failure),
            Section(h, {
              title: "Fraud rules",
              subtitle: "Every payment is scored before routing",
              children: h.div.class("ds-form").children(
                h.div.class("ds-form-row").children(
                  NumberField(h, {
                    key: "review-at",
                    props: {
                      name: "fraud-review-at",
                      label: "Review at score",
                      value: reviewAt,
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
                      value: blockAt,
                      hint: "85 fails the payment as blocked.",
                      min: 0,
                      max: 100,
                      step: 1,
                      suffix: ""
                    },
                    onEmit: ({ value }) => SettingsMessage.UpdatedBlockAt({ value })
                  })
                ),
                h.div.class("ds-form-row").children(
                  Checkbox(h, {
                    key: "amount-rule",
                    props: {
                      label: "Amount above a threshold",
                      checked: model.amountEnabled ?? config.amount.enabled,
                      name: "fraud-amount",
                      disabled: false
                    },
                    onEmit: ({ checked }) => SettingsMessage.ToggledAmount({ checked })
                  }),
                  Checkbox(h, {
                    key: "velocity-rule",
                    props: {
                      label: "Velocity per card, phone, email and IP",
                      checked: model.velocityEnabled ?? config.velocity.enabled,
                      name: "fraud-velocity",
                      disabled: false
                    },
                    onEmit: ({ checked }) => SettingsMessage.ToggledVelocity({ checked })
                  }),
                  Checkbox(h, {
                    key: "country-rule",
                    props: {
                      label: "Shopper country differs from the card or phone",
                      checked: model.countryEnabled ?? config.country.enabled,
                      name: "fraud-country",
                      disabled: false
                    },
                    onEmit: ({ checked }) => SettingsMessage.ToggledCountry({ checked })
                  }),
                  Checkbox(h, {
                    key: "blocklist-rule",
                    props: {
                      label: "Blocklist",
                      checked: model.blocklistEnabled ?? config.blocklist.enabled,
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
                      value: hourlyLimit,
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
                      value: dailyLimit,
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
                  Button(h, {
                    label: "Add threshold",
                    icon: "plus"
                  }).on("click", SettingsMessage.ClickedAddThreshold()),
                  h.span.class("ds-inline-meta").children(thresholdText(config))
                ),
                config.amount.thresholds.length === 0
                  ? undefined
                  : h.table.class("ds-table", "ds-table-sm").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Currency"),
                          h.th.class("num").children("Above"),
                          h.th.children("")
                        )
                      ),
                      h.tbody.children(
                        config.amount.thresholds.map((entry) =>
                          h.tr.key(entry.currency).children(
                            h.td.children(entry.currency),
                            h.td.class("num").children(fromMinor(entry.amount, entry.currency)),
                            h.td.children(
                              h.div.class("ds-row-actions").children(
                                IconButton(h, {
                                  label: `Remove the ${entry.currency} threshold`,
                                  icon: "close",
                                  size: "sm",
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
                    value: model.cardTokens ?? joined(config.blocklist.cardTokens),
                    placeholder: "tok_…, tok_…",
                    mono: true,
                    onInput: (value) => SettingsMessage.UpdatedCardTokens({ value })
                  }),
                  TextField(h, {
                    name: "fraud-phones",
                    label: "Blocked phone numbers",
                    value: model.phones ?? joined(config.blocklist.phones),
                    placeholder: "+229 97 00 00 00",
                    mono: true,
                    onInput: (value) => SettingsMessage.UpdatedPhones({ value })
                  })
                ),
                h.div.class("ds-form-row").children(
                  TextField(h, {
                    name: "fraud-emails",
                    label: "Blocked emails",
                    value: model.emails ?? joined(config.blocklist.emails),
                    placeholder: "shopper@example.com",
                    mono: true,
                    onInput: (value) => SettingsMessage.UpdatedEmails({ value })
                  }),
                  TextField(h, {
                    name: "fraud-ips",
                    label: "Blocked IP addresses",
                    value: model.ips ?? joined(config.blocklist.ips),
                    placeholder: "203.0.113.10",
                    mono: true,
                    onInput: (value) => SettingsMessage.UpdatedIps({ value })
                  })
                ),
                TextField(h, {
                  name: "fraud-countries",
                  label: "Blocked countries",
                  value: model.countries ?? joined(config.blocklist.countries),
                  placeholder: "NG, US",
                  hint: "Two-letter country codes, separated by commas.",
                  mono: true,
                  maxLength: 120,
                  onInput: (value) => SettingsMessage.UpdatedCountries({ value })
                }),
                h.div.class("ds-form-actions").children(
                  Button(h, { label: "Save fraud rules", icon: "check", variant: "primary" }).on(
                    "click",
                    SettingsMessage.ClickedSave()
                  )
                )
              )
            })
          )
        }
      })
    )
})

export const SettingsPage = SettingsView.pipe(
  Component.provide([GetFraudRules.layer, SaveFraudRules.layer])
)
