import {
  CurrencyCode,
  PayoutId,
  PayoutState,
  currencyCodes,
  mobileMoneyProvidersFor,
  toMinor
} from "@zepay/domain"
import type {
  CurrencyCode as CurrencyCodeType,
  MobileMoneyProvider,
  Payout
} from "@zepay/domain"
import { PayoutCreateRequest } from "@zepay/api-spec"
import type { PayoutCounts } from "@zepay/api-spec"
import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Amount,
  Badge,
  Button,
  ConfirmDialog,
  CountryItem,
  CurrencyItem,
  Drawer,
  EmptyState,
  Facts,
  IconButton,
  IdChip,
  MoneyField,
  RelativeTime,
  Section,
  SelectField,
  TabBar,
  TextField,
  Toast
} from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { NetworkName, ProviderName } from "#components/ProviderName"
import { countryLabel } from "#domain/country"
import { formatAmount, shortId } from "#domain/money"
import { payoutAttemptTone, payoutTone } from "#domain/tone"
import { PayoutsTag } from "#domain/tags"
import { ListConnectors } from "#queries/connectors"
import { GetPayout, GetPayoutCounts, ListPayouts } from "#queries/payouts"
import { Zepay } from "#sdk/Zepay"
import { AppRoute, PayoutsRoute } from "../../routes.ts"
import type { PayoutsRouteValue } from "../../routes.ts"

type TabValue = "" | PayoutState

const decodeState = Schema.decodeUnknownOption(PayoutState)
const decodeNetwork = Schema.decodeUnknownOption(
  Schema.Literals(["mtn", "orange", "mpesa", "moov", "wave", "celtiis", "togocom", "free", "airtel"])
)

const mobileMoneyCurrencies: ReadonlyArray<CurrencyCodeType> = currencyCodes.filter(
  (currency) => mobileMoneyProvidersFor(currency).length > 0
)

const countriesOf: Readonly<Partial<Record<CurrencyCodeType, ReadonlyArray<string>>>> = {
  XOF: ["BJ", "CI", "SN", "TG", "BF"],
  XAF: ["CM", "CG"],
  GHS: ["GH"],
  KES: ["KE"],
  NGN: ["NG"],
  RWF: ["RW"],
  UGX: ["UG"],
  ZMW: ["ZM"]
}

const countriesFor = (currency: CurrencyCodeType): ReadonlyArray<string> => countriesOf[currency] ?? []

const networkNames: Record<MobileMoneyProvider, string> = {
  mtn: "MTN",
  orange: "Orange",
  mpesa: "M-Pesa",
  moov: "Moov",
  wave: "Wave",
  celtiis: "Celtiis",
  togocom: "Togocom",
  free: "Free",
  airtel: "Airtel"
}

const networkLabel = (network: MobileMoneyProvider): string => networkNames[network]

const networkItems = (currency: CurrencyCodeType) =>
  mobileMoneyProvidersFor(currency).map((network) => ({
    value: network,
    label: networkLabel(network),
    logo: network
  }))

const countryItems = (currency: CurrencyCodeType) =>
  countriesFor(currency).map((country) => CountryItem(country, countryLabel(country)))

const patch = (route: PayoutsRouteValue, state: PayoutState | undefined) =>
  Router.patchSearch(AppRoute, route, { state }).pipe(Command.asNoop)

const tabOf = (counts: PayoutCounts | undefined, active: TabValue): ReadonlyArray<TabItem<TabValue>> => {
  const withCount = (value: TabValue, label: string, count: number): TabItem<TabValue> =>
    counts === undefined ? { value, label } : { value, label, count }
  const items: ReadonlyArray<TabItem<TabValue> & { readonly count?: number }> = [
    { value: "", label: "All" },
    withCount("succeeded", "Succeeded", counts?.succeeded ?? 0),
    withCount("processing", "Processing", counts?.processing ?? 0),
    withCount("pending", "Pending", counts?.pending ?? 0),
    withCount("failed", "Failed", counts?.failed ?? 0)
  ]
  return items.filter(
    (tab) => tab.value === "" || tab.value === active || counts === undefined || (tab.count ?? 0) > 0
  )
}

export const PayoutsPageMessage = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String },
  OpenedPayout: { id: Schema.String },
  ClosedPayout: {},
  SettledPayout: {},
  OpenedForm: {},
  RequestedCloseForm: {},
  ClosedForm: {},
  CancelledDiscard: {},
  ConfirmedDiscard: {},
  SettledForm: {},
  UpdatedName: { value: Schema.String },
  UpdatedPhone: { value: Schema.String },
  UpdatedAmount: { value: Schema.String },
  UpdatedReason: { value: Schema.String },
  PickedCurrency: { value: Schema.String },
  PickedCountry: { value: Schema.String },
  PickedNetwork: { value: Schema.String },
  SubmittedForm: {},
  MintedPayoutKey: { key: Schema.String },
  CompletedSend: { payout: Schema.Struct({ id: PayoutId }) },
  FailedSend: { failure: Schema.Struct({ message: Schema.String }) }
})

export class MintPayoutKey extends Command.Service<MintPayoutKey>()("dashboard/MintPayoutKey", {
  args: {},
  success: PayoutsPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.sync(() => () =>
      Effect.sync(() => PayoutsPageMessage.MintedPayoutKey({ key: crypto.randomUUID() }))
    )
  )
}

export class SendPayout extends Command.Service<SendPayout>()("dashboard/SendPayout", {
  args: { request: PayoutCreateRequest, idempotencyKey: Schema.String },
  success: PayoutsPageMessage,
  invalidates: () => [PayoutsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ request, idempotencyKey }) =>
        zepay.payouts
          .create(request, idempotencyKey)
          .pipe(
            Effect.match({
              onSuccess: (payout) => PayoutsPageMessage.CompletedSend({ payout: { id: payout.id } }),
              onFailure: (failure) => PayoutsPageMessage.FailedSend({ failure: { message: failure.message } })
            })
          )
    })
  )
}

const sameRequest = Schema.toEquivalence(PayoutCreateRequest)

// The request last submitted and its idempotency key, which is null until minted.
const PayoutSubmission = Schema.Struct({
  request: PayoutCreateRequest,
  key: Schema.NullOr(Schema.String)
})

const PayoutModel = Schema.Struct({
  sending: Schema.Boolean,
  attempt: Schema.NullOr(PayoutSubmission),
  selected: Schema.NullOr(Schema.String),
  formOpen: Schema.Boolean,
  dirty: Schema.Boolean,
  confirmClose: Schema.Boolean,
  name: Schema.String,
  phone: Schema.String,
  amount: Schema.String,
  currency: CurrencyCode,
  country: Schema.String,
  network: Schema.String,
  reason: Schema.String,
  notice: Schema.NullOr(Schema.Struct({ id: Schema.Int, text: Schema.String })),
  failure: Schema.NullOr(Schema.String)
})

type PayoutModel = typeof PayoutModel.Type

const emptyModel: PayoutModel = {
  sending: false,
  attempt: null,
  selected: null,
  formOpen: false,
  dirty: false,
  confirmClose: false,
  name: "",
  phone: "",
  amount: "",
  currency: "XOF",
  country: "BJ",
  network: "mtn",
  reason: "",
  notice: null,
  failure: null
}

const closedForm = (model: PayoutModel): PayoutModel => ({
  ...model,
  formOpen: false,
  dirty: false,
  confirmClose: false,
  attempt: null,
  failure: null
})

const requestOf = (model: PayoutModel): PayoutCreateRequest | undefined => {
  const minor = toMinor(model.amount, model.currency)
  const network = decodeNetwork(model.network)
  const phone = model.phone.trim()
  if (Option.isNone(minor) || minor.value <= 0n || phone === "" || Option.isNone(network)) {
    return undefined
  }
  return {
    amount: { currency: model.currency, amount: minor.value },
    recipient: {
      ...(model.name.trim() === "" ? undefined : { name: model.name.trim() }),
      phoneNumber: phone,
      network: network.value,
      country: model.country
    },
    ...(model.reason.trim() === "" ? undefined : { reason: model.reason.trim() })
  }
}

export const PayoutsPageNoDeps = Html.component({
  name: "PayoutsPage",
  props: Schema.Struct({ route: PayoutsRoute }),
  model: PayoutModel,
  message: PayoutsPageMessage,
  queries: {
    counts: { query: GetPayoutCounts, args: () => ({}) },
    payouts: {
      query: ListPayouts,
      args: ({ props }) => ({
        limit: 100,
        ...(props.route.search.state === undefined ? undefined : { state: props.route.search.state })
      })
    },
    selected: {
      query: GetPayout,
      args: ({ model }) => {
        if (model.selected === null) {
          return undefined
        }
        return Option.match(Schema.decodeUnknownOption(PayoutId)(model.selected), {
          onNone: () => undefined,
          onSome: (id) => ({ id })
        })
      }
    },
    connectors: { query: ListConnectors, args: () => ({}) }
  }
}).make({
  init: () => emptyModel,
  update: ($, message) =>
    PayoutsPageMessage.match(message, {
      PickedTab: ({ value }) =>
        $.run(patch($.props.route, Option.getOrUndefined(decodeState(value)))),
      OpenedPayout: ({ id }) => $.evolve({ selected: id }),
      ClosedPayout: () => $.evolve({ selected: null }),
      SettledPayout: () => $.model,
      OpenedForm: () =>
        $.model.formOpen
          ? $.model
          : $.evolve({ formOpen: true, dirty: false, confirmClose: false, attempt: null, failure: null }),
      RequestedCloseForm: () => {
        if ($.model.sending) {
          return $.model
        }
        return $.model.dirty ? $.evolve({ confirmClose: true }) : $.set(closedForm($.model))
      },
      ClosedForm: () => ($.model.sending ? $.model : $.set(closedForm($.model))),
      CancelledDiscard: () => $.evolve({ confirmClose: false }),
      ConfirmedDiscard: () => ($.model.sending ? $.model : $.set(closedForm($.model))),
      SettledForm: () => $.model,
      UpdatedName: ({ value }) => $.evolve({ name: value, dirty: true }),
      UpdatedPhone: ({ value }) => $.evolve({ phone: value, dirty: true }),
      UpdatedAmount: ({ value }) => $.evolve({ amount: value, dirty: true }),
      UpdatedReason: ({ value }) => $.evolve({ reason: value, dirty: true }),
      PickedCurrency: ({ value }) => {
        const currency = Option.getOrUndefined(Schema.decodeUnknownOption(CurrencyCode)(value)) ?? "XOF"
        return $.evolve({
          currency,
          country: countriesFor(currency)[0] ?? "BJ",
          network: mobileMoneyProvidersFor(currency)[0] ?? "mtn",
          dirty: true
        })
      },
      PickedCountry: ({ value }) => $.evolve({ country: value, dirty: true }),
      PickedNetwork: ({ value }) => $.evolve({ network: value, dirty: true }),
      SubmittedForm: () => {
        if ($.model.sending) {
          return $.model
        }
        const request = requestOf($.model)
        if (request === undefined) {
          return $.evolve({ failure: "Enter a phone number and an amount, then pick the network." })
        }
        const previous = $.model.attempt
        if (previous !== null && previous.key !== null && sameRequest(previous.request, request)) {
          return $.evolve({ sending: true, failure: null }).run(
            SendPayout.make({ request: previous.request, idempotencyKey: previous.key })
          )
        }
        return $.evolve({ sending: true, attempt: { request, key: null }, failure: null }).run(
          MintPayoutKey.make({})
        )
      },
      MintedPayoutKey: ({ key }) => {
        const { sending, attempt } = $.model
        if (!sending || attempt === null || attempt.key !== null) {
          return $.model
        }
        return $.evolve({ attempt: { request: attempt.request, key } }).run(
          SendPayout.make({ request: attempt.request, idempotencyKey: key })
        )
      },
      CompletedSend: ({ payout }) => {
        const base: PayoutModel = {
          ...emptyModel,
          selected: payout.id,
          notice: {
            id: ($.model.notice?.id ?? 0) + 1,
            text: `Payout ${shortId(payout.id)} sent.`
          }
        }
        return $.evolve(base)
      },
      FailedSend: ({ failure }) => $.evolve({ sending: false, failure: failure.message })
    }),
  head: () => [Head.title("Payouts")],
  view: (h, model) => {
    const state = h.props.route.search.state
    const counts = AsyncResult.isSuccess(h.queries.counts) ? h.queries.counts.value : undefined
    const accounts = AsyncResult.isSuccess(h.queries.connectors) ? h.queries.connectors.value.data : []

    const detail = (payout: Payout) =>
      h.div.class("stack").children(
        Section(h, {
          title: "Payout",
          subtitle: payout.recipient.name ?? undefined,
          actions: [
            Amount(h, {
              code: payout.amount.currency,
              value: formatAmount(payout.amount.amount, payout.amount.currency),
              className: "ds-page-amount"
            }),
            Badge(h, payout.state, payoutTone[payout.state])
          ],
          children: Facts(h, [
            ["Recipient", payout.recipient.name ?? "No name"],
            ["Phone", payout.recipient.phoneNumber],
            ["Network", NetworkName(h, { network: payout.recipient.network, name: networkLabel(payout.recipient.network) })],
            ["Country", countryLabel(payout.recipient.country)],
            ["Reason", payout.reason ?? "none"],
            ["Created", RelativeTime(h, payout.createdAt)],
            ["Provider reason", payout.failureReason ?? "none"],
            [
              "Provider fee",
              payout.fee === undefined
                ? "none"
                : Amount(h, {
                    code: payout.fee.amount.currency,
                    value: formatAmount(payout.fee.amount.amount, payout.fee.amount.currency)
                  })
            ]
          ])
        }),
        Section(h, {
          title: "Attempts",
          subtitle: "Why this provider",
          children:
            payout.attempts.length === 0
              ? EmptyState(h, {
                  title: "Not routed yet",
                  hint: "No provider account has been asked to send this payout.",
                  icon: "routing"
                })
              : h.div.class("attempts").children(
                  payout.attempts.map((attempt) =>
                    h.article.key(attempt.id).class("attempt").children(
                      h.header.class("attempt-head").children(
                        h.span.class("attempt-connector").children(
                          ProviderName(h, { accounts, accountId: attempt.connectorAccountId })
                        ),
                        Badge(h, attempt.result, payoutAttemptTone[attempt.result]),
                        h.span.class("ds-inline-meta").children(RelativeTime(h, attempt.createdAt))
                      ),
                      attempt.routingDecision === undefined
                        ? undefined
                        : h.p.class("decision-reason").children(attempt.routingDecision.reason),
                      attempt.reason === undefined
                        ? undefined
                        : h.p.class("ds-inline-meta").children(`Provider code ${attempt.reason}`)
                    )
                  )
                )
        })
      )

    const form = h.div.class("stack").children(
      TextField(h, {
        name: "payout-name",
        label: "Recipient name",
        value: model.name,
        optional: true,
        placeholder: "Awa Kone",
        onInput: (value) => PayoutsPageMessage.UpdatedName({ value })
      }),
      TextField(h, {
        name: "payout-phone",
        label: "Phone number",
        value: model.phone,
        type: "tel",
        inputMode: "tel",
        required: true,
        placeholder: "22997000000",
        hint: "The country code, without a plus sign.",
        onInput: (value) => PayoutsPageMessage.UpdatedPhone({ value })
      }),
      SelectField(h, {
        key: "payout-currency",
        props: {
          name: "payout-currency",
          label: "Currency",
          value: model.currency,
          placeholder: "Pick a currency",
          hint: "",
          invalid: "",
          compact: false,
          disabled: false,
          hideLabel: false,
          items: mobileMoneyCurrencies.map((currency) => CurrencyItem(currency))
        },
        onEmit: ({ value }) => PayoutsPageMessage.PickedCurrency({ value })
      }),
      SelectField(h, {
        key: "payout-country",
        props: {
          name: "payout-country",
          label: "Country",
          value: model.country,
          placeholder: "Pick a country",
          hint: "",
          invalid: "",
          compact: false,
          disabled: false,
          hideLabel: false,
          items: countryItems(model.currency)
        },
        onEmit: ({ value }) => PayoutsPageMessage.PickedCountry({ value })
      }),
      SelectField(h, {
        key: `payout-network-${model.currency}`,
        props: {
          name: "payout-network",
          label: "Network",
          value: model.network,
          placeholder: "Pick a network",
          hint: "",
          invalid: "",
          compact: false,
          disabled: false,
          hideLabel: false,
          items: networkItems(model.currency)
        },
        onEmit: ({ value }) => PayoutsPageMessage.PickedNetwork({ value })
      }),
      MoneyField(h, {
        name: "payout-amount",
        label: "Amount",
        currency: model.currency,
        value: model.amount,
        onInput: (value) => PayoutsPageMessage.UpdatedAmount({ value })
      }),
      TextField(h, {
        name: "payout-reason",
        label: "Reason",
        value: model.reason,
        optional: true,
        maxLength: 140,
        placeholder: "Supplier settlement",
        onInput: (value) => PayoutsPageMessage.UpdatedReason({ value })
      }),
      model.failure === null
        ? undefined
        : h.p.class("ds-error").attr("role", "alert").children(model.failure)
    )

    const selected = AsyncResult.isSuccess(h.queries.selected) ? h.queries.selected.value : undefined

    return h.div.class("page").children(
      model.notice === null
        ? undefined
        : Toast(h, model.notice.text, { life: true }).key(String(model.notice.id)),
      h.section.class("ds-card", "list-card").children(
        h.div.class("list-bar").children(
          TabBar(h, {
            label: "Payout state",
            value: state ?? "",
            items: tabOf(counts, state ?? ""),
            onPick: (value) => PayoutsPageMessage.PickedTab({ value }),
            keepInView: true
          }),
          h.div.class("list-bar-action").children(
            Button(h, { label: "Send payout", icon: "money", variant: "primary" }).on(
              "click",
              PayoutsPageMessage.OpenedForm()
            )
          )
        ),
        h.div.class("ds-table-scroll").children(
          AsyncResult.matchWithError(h.queries.payouts, {
            onInitial: () => LoadingBlock(h, "Loading payouts…"),
            onError: (error) => FailureBlock(h, error),
            onDefect: (defect) => DefectBlock(h, defect),
            onSuccess: ({ value: page }) => {
              if (page.data.length === 0) {
                return EmptyState(h, {
                  title: state === undefined ? "No payouts yet" : "No payouts in this state",
                  hint:
                    state === undefined
                      ? "Send money to a mobile money wallet from this page."
                      : "Pick another state to see the other payouts.",
                  icon: "money"
                })
              }
              return h.table.class("ds-table", "payouts-table").children(
                h.thead.children(
                  h.tr.children(
                    h.th.children("Payout"),
                    h.th.children("Recipient"),
                    h.th.children("Created"),
                    h.th.children("Reason"),
                    h.th.class("num").children("Amount"),
                    h.th.children("State"),
                    h.th.children("")
                  )
                ),
                h.tbody.children(
                  page.data.map((payout) =>
                    h.tr
                      .key(payout.id)
                      .class("is-clickable")
                      .on("click", PayoutsPageMessage.OpenedPayout({ id: payout.id }))
                      .children(
                      h.td.class("cell-id").children(
                        IdChip(h, { key: payout.id, props: { value: payout.id, href: "" } })
                      ),
                      h.td.class("cell-main").children(
                        h.div.class("ds-cell-stack").children(
                          h.span.class("ds-cell-title").children(
                            payout.recipient.name ??
                              NetworkName(h, {
                                network: payout.recipient.network,
                                name: networkLabel(payout.recipient.network)
                              })
                          ),
                          h.span.class("ds-cell-meta").children(payout.recipient.phoneNumber)
                        )
                      ),
                      h.td.class("cell-created").children(RelativeTime(h, payout.createdAt)),
                      h.td.class("cell-reason").children(
                        h.span.class("ds-inline-meta").children(payout.reason ?? "none")
                      ),
                      h.td.class("num cell-amount").children(
                        Amount(h, {
                          code: payout.amount.currency,
                          value: formatAmount(payout.amount.amount, payout.amount.currency)
                        })
                      ),
                      h.td.class("cell-state").children(Badge(h, payout.state, payoutTone[payout.state])),
                      h.td.class("cell-action").children(
                        IconButton(h, {
                          label: `Open payout ${shortId(payout.id)}`,
                          icon: "arrowRight",
                          tooltip: "Open this payout",
                          variant: "ghost"
                        }).on("click", PayoutsPageMessage.OpenedPayout({ id: payout.id }))
                      )
                    )
                  )
                )
              )
            }
          })
        )
      ),
      model.selected === null
        ? undefined
        : Drawer(h, {
            key: model.selected,
            open: true,
            title: "Payout",
            subtitle: selected === undefined ? undefined : shortId(selected.id),
            onClose: () => PayoutsPageMessage.ClosedPayout(),
            onOpen: () => PayoutsPageMessage.SettledPayout(),
            onSettled: () => PayoutsPageMessage.SettledPayout(),
            body: AsyncResult.matchWithError(h.queries.selected, {
              onInitial: () => LoadingBlock(h, "Loading the payout…"),
              onError: (error) => FailureBlock(h, error),
              onDefect: (defect) => DefectBlock(h, defect),
              onSuccess: ({ value }) => detail(value)
            })
          }),
      Drawer(h, {
        key: "send-payout",
        open: model.formOpen,
        title: "Send payout",
        subtitle: "Money leaves the provider balance you route to.",
        onClose: () => PayoutsPageMessage.RequestedCloseForm(),
        onOpen: () => PayoutsPageMessage.OpenedForm(),
        onSettled: () => PayoutsPageMessage.SettledForm(),
        body: form,
        footer: [
          IconButton(h, {
            icon: "close",
            label: "Cancel",
            tooltip: "Close without sending",
            variant: "ghost",
            disabled: model.sending
          }).on("click", PayoutsPageMessage.RequestedCloseForm()),
          Button(h, {
            label: "Send payout",
            variant: "primary",
            icon: "money",
            loading: model.sending,
            disabled: model.sending
          }).on("click", PayoutsPageMessage.SubmittedForm())
        ]
      }),
      model.confirmClose
        ? ConfirmDialog(h, {
            key: "discard-payout",
            title: "Discard this payout?",
            body: "The recipient and amount you entered will be lost.",
            confirm: "Discard",
            onCancel: PayoutsPageMessage.CancelledDiscard(),
            onConfirm: PayoutsPageMessage.ConfirmedDiscard(),
            onSettled: PayoutsPageMessage.SettledForm()
          })
        : undefined
    )
  }
})

export const PayoutsPage = PayoutsPageNoDeps.pipe(
  Component.provide([
    GetPayoutCounts.layer,
    ListPayouts.layer,
    GetPayout.layer,
    ListConnectors.layer,
    MintPayoutKey.layer,
    SendPayout.layer
  ])
)
