import {
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEndpointCreateRequest,
  WebhookEndpointUpdateRequest,
  isWebhookAddress,
  webhookEventNames
} from "@zepay/api-spec"
import type { WebhookEventName } from "@zepay/api-spec"
import { WebhookId } from "@zepay/domain"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  countLabel,
  Drawer,
  EmptyState,
  Facts,
  Icon,
  IconButton,
  IdChip,
  RelativeTime,
  Section,
  Switch,
  TabBar,
  Tabs,
  TextField
} from "@zepay/ui"
import type { IconName, Tone } from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { eventFamily, eventIcon } from "#domain/events"
import type { EventFamily } from "#domain/events"
import { formatRate } from "#domain/money"
import { connectorTone, deliveryTone } from "#domain/tone"
import { WebhooksTag } from "#domain/tags"
import { ListEvents } from "#queries/payments"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute } from "../../routes.ts"

const familyOrder: ReadonlyArray<{ readonly family: EventFamily; readonly label: string; readonly icon: IconName }> = [
  { family: "payment", label: "Payments", icon: "payments" },
  { family: "refund", label: "Refunds", icon: "refunds" },
  { family: "payout", label: "Payouts", icon: "banknote" },
  { family: "subscription", label: "Subscriptions", icon: "calendar" },
  { family: "recovery", label: "Recovery", icon: "reload" },
  { family: "reconciliation", label: "Reconciliation", icon: "chart" }
]

const eventsOfFamily = (family: EventFamily): ReadonlyArray<WebhookEventName> =>
  webhookEventNames.filter((name) => eventFamily(name) === family)

const recordOf = (names: ReadonlyArray<string>): Record<string, boolean> =>
  Object.fromEntries(webhookEventNames.map((name) => [name, names.includes(name)]))

const withFamily = (selected: Record<string, boolean>, family: string, checked: boolean) => {
  const next = { ...selected }
  for (const name of webhookEventNames) {
    if (eventFamily(name) === family) {
      next[name] = checked
    }
  }
  return next
}

const selectedEvents = (selected: Record<string, boolean>): ReadonlyArray<WebhookEventName> =>
  webhookEventNames.filter((name) => selected[name] === true)

const nonEmptyEvents = (selected: Record<string, boolean>): WebhookEndpointCreateRequest["events"] | undefined => {
  const [first, ...rest] = selectedEvents(selected)
  return first === undefined ? undefined : [first, ...rest]
}

const addressError = (value: string): string | undefined => {
  if (value.trim() === "") {
    return "Add an endpoint address."
  }
  return isWebhookAddress(value)
    ? undefined
    : "Enter a full address, such as https://shop.example/webhooks."
}

const decodeWebhookId = Schema.decodeUnknownOption(WebhookId)

const maskedSecret = "whsec_••••••••••••••••••••"

const splitUrl = (url: string): { readonly host: string; readonly path: string } => {
  const scheme = url.indexOf("://")
  const rest = scheme === -1 ? url : url.slice(scheme + 3)
  const slash = rest.indexOf("/")
  return slash === -1 ? { host: rest, path: "/" } : { host: rest.slice(0, slash), path: rest.slice(slash) }
}

const deliveryStatusLabel = (delivery: typeof WebhookDelivery.Type): string => {
  if (delivery.lastStatusCode !== undefined) {
    return String(delivery.lastStatusCode)
  }
  switch (delivery.status) {
    case "pending":
      return "Queued"
    case "succeeded":
      return "Succeeded"
    case "failed":
      return "Failed"
    case "failing":
      return "Retrying"
  }
}

const deliveryBadgeTone = (delivery: typeof WebhookDelivery.Type): Tone => {
  if (delivery.lastStatusCode !== undefined) {
    return delivery.lastStatusCode >= 200 && delivery.lastStatusCode < 300 ? "ok" : "danger"
  }
  return deliveryTone[delivery.status]
}

export const WebhooksPageMessage = UiSchema.TaggedEnum({
  PickedTab: { tab: Schema.Literals(["endpoints", "events"]) },
  OpenedCreate: {},
  ClosedCreate: {},
  SettledCreate: {},
  UpdatedCreateUrl: { value: Schema.String },
  UpdatedCreateDescription: { value: Schema.String },
  ToggledCreateEvent: { name: Schema.String, checked: Schema.Boolean },
  ToggledCreateFamily: { family: Schema.String, checked: Schema.Boolean },
  ClickedCreateEndpoint: {},
  CreatedEndpoint: { secret: Schema.String },
  FailedCreateEndpoint: { failure: ZepayFailure },
  ClickedCopySecret: { value: Schema.String },
  CopiedSecret: {},
  FailedCopySecret: {},
  OpenedEndpoint: { id: Schema.String },
  ClosedEndpoint: {},
  SettledEndpoint: {},
  PickedSheetTab: { tab: Schema.Literals(["deliveries", "events", "settings"]) },
  LoadedEndpoint: { endpoint: WebhookEndpoint, deliveries: Schema.Array(WebhookDelivery) },
  FailedLoadEndpoint: { failure: ZepayFailure },
  UpdatedUrl: { value: Schema.String },
  UpdatedDescription: { value: Schema.String },
  ToggledEditEvent: { name: Schema.String, checked: Schema.Boolean },
  ToggledEditFamily: { family: Schema.String, checked: Schema.Boolean },
  ClickedSaveEndpoint: {},
  SavedEndpoint: { endpoint: WebhookEndpoint },
  ToggledEnabled: { checked: Schema.Boolean },
  ToggledSecretReveal: {},
  ClickedRollSecret: {},
  CancelledRollSecret: {},
  SettledRollSecret: {},
  ConfirmedRollSecret: {},
  RolledSecret: { secret: Schema.String },
  ClickedTestEvent: {},
  CompletedTestEvent: { delivery: WebhookDelivery },
  ClickedDelivery: { id: Schema.String },
  ClickedReplayDelivery: { id: Schema.String },
  CompletedReplayDelivery: { delivery: WebhookDelivery },
  FailedAction: { failure: ZepayFailure }
})

type WebhooksMessage = typeof WebhooksPageMessage.Type

export class CreateWebhookEndpoint extends Command.Service<CreateWebhookEndpoint>()(
  "dashboard/CreateWebhookEndpoint",
  {
    args: { endpoint: WebhookEndpointCreateRequest },
    success: WebhooksPageMessage,
    invalidates: () => [WebhooksTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ endpoint }) =>
        zepay.webhooks.createEndpoint(endpoint).pipe(
          Effect.match({
            onSuccess: ({ secret }) => WebhooksPageMessage.CreatedEndpoint({ secret }),
            onFailure: (failure) => WebhooksPageMessage.FailedCreateEndpoint({ failure })
          })
        )
    })
  )
}

export class CopyWebhookSecret extends Command.Service<CopyWebhookSecret>()(
  "dashboard/CopyWebhookSecret",
  { args: { text: Schema.String }, success: WebhooksPageMessage }
) {
  static readonly layer = this.toLayer(
    Effect.sync(() => ({ text }: { readonly text: string }) =>
      Effect.tryPromise({
        try: () => navigator.clipboard.writeText(text),
        catch: () => "clipboard_unavailable" as const
      }).pipe(
        Effect.match({
          onSuccess: () => WebhooksPageMessage.CopiedSecret(),
          onFailure: () => WebhooksPageMessage.FailedCopySecret()
        })
      )
    )
  )
}

export class LoadWebhookEndpoint extends Command.Service<LoadWebhookEndpoint>()(
  "dashboard/LoadWebhookEndpoint",
  { args: { id: WebhookId }, success: WebhooksPageMessage }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        Effect.gen(function*() {
          const endpoint = yield* zepay.webhooks.getEndpoint(id)
          const page = yield* zepay.webhooks.listDeliveries(id, { limit: 50 })
          return { endpoint, deliveries: page.data }
        }).pipe(
          Effect.match({
            onSuccess: ({ endpoint, deliveries }) =>
              WebhooksPageMessage.LoadedEndpoint({ endpoint, deliveries }),
            onFailure: (failure) => WebhooksPageMessage.FailedLoadEndpoint({ failure })
          })
        )
    })
  )
}

export class UpdateWebhookEndpoint extends Command.Service<UpdateWebhookEndpoint>()(
  "dashboard/UpdateWebhookEndpoint",
  {
    args: { id: WebhookId, request: WebhookEndpointUpdateRequest },
    success: WebhooksPageMessage,
    invalidates: () => [WebhooksTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id, request }) =>
        zepay.webhooks.updateEndpoint(id, request).pipe(
          Effect.match({
            onSuccess: (endpoint) => WebhooksPageMessage.SavedEndpoint({ endpoint }),
            onFailure: (failure) => WebhooksPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class RollWebhookSecret extends Command.Service<RollWebhookSecret>()(
  "dashboard/RollWebhookSecret",
  {
    args: { id: WebhookId },
    success: WebhooksPageMessage,
    invalidates: () => [WebhooksTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.webhooks.rollSecret(id).pipe(
          Effect.match({
            onSuccess: ({ secret }) => WebhooksPageMessage.RolledSecret({ secret }),
            onFailure: (failure) => WebhooksPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class TestWebhookEndpoint extends Command.Service<TestWebhookEndpoint>()(
  "dashboard/TestWebhookEndpoint",
  {
    args: { id: WebhookId },
    success: WebhooksPageMessage,
    invalidates: () => [WebhooksTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.webhooks.testEndpoint(id).pipe(
          Effect.match({
            onSuccess: (delivery) => WebhooksPageMessage.CompletedTestEvent({ delivery }),
            onFailure: (failure) => WebhooksPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class ReplayWebhookDelivery extends Command.Service<ReplayWebhookDelivery>()(
  "dashboard/ReplayWebhookDelivery",
  {
    args: { id: Schema.String },
    success: WebhooksPageMessage,
    invalidates: () => [WebhooksTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.webhooks.replayDelivery(id).pipe(
          Effect.match({
            onSuccess: (delivery) => WebhooksPageMessage.CompletedReplayDelivery({ delivery }),
            onFailure: (failure) => WebhooksPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export const WebhooksPageNoDeps = Html.component({
  name: "WebhooksPage",
  model: Schema.Struct({
    tab: Schema.Literals(["endpoints", "events"]),
    createOpen: Schema.Boolean,
    createUrl: Schema.String,
    createDescription: Schema.String,
    createUrlError: Schema.NullOr(Schema.String),
    creating: Schema.Boolean,
    createEvents: Schema.Record(Schema.String, Schema.Boolean),
    createdSecret: Schema.NullOr(Schema.String),
    openId: Schema.NullOr(Schema.String),
    sheetTab: Schema.Literals(["deliveries", "events", "settings"]),
    endpoint: Schema.NullOr(WebhookEndpoint),
    deliveries: Schema.Array(WebhookDelivery),
    editUrl: Schema.String,
    editDescription: Schema.String,
    editUrlError: Schema.NullOr(Schema.String),
    editEvents: Schema.Record(Schema.String, Schema.Boolean),
    revealed: Schema.Boolean,
    confirmRoll: Schema.Boolean,
    expanded: Schema.NullOr(Schema.String),
    notice: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(ZepayFailure)
  }),
  message: WebhooksPageMessage,
  queries: {
    endpoints: { query: ListWebhookEndpoints, args: () => ({ limit: 50 }) },
    events: { query: ListEvents, args: () => ({ limit: 50 }) }
  }
}).make({
  init: () => ({
    tab: "endpoints",
    createOpen: false,
    createUrl: "",
    createDescription: "",
    createUrlError: null,
    creating: false,
    createEvents: { "payment.succeeded": true, "payment.failed": true },
    createdSecret: null,
    openId: null,
    sheetTab: "deliveries",
    endpoint: null,
    deliveries: [],
    editUrl: "",
    editDescription: "",
    editUrlError: null,
    editEvents: {},
    revealed: false,
    confirmRoll: false,
    expanded: null,
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    WebhooksPageMessage.match(message, {
      PickedTab: ({ tab }) => $.evolve({ tab }),
      OpenedCreate: () =>
        $.evolve({
          createOpen: true,
          createdSecret: null,
          createUrl: "",
          createDescription: "",
          createUrlError: null,
          createEvents: { "payment.succeeded": true, "payment.failed": true },
          notice: null,
          failure: null
        }),
      ClosedCreate: () => $.evolve({ createOpen: false, createdSecret: null, notice: null, failure: null }),
      SettledCreate: () => $.model,
      UpdatedCreateUrl: ({ value }) => $.evolve({ createUrl: value, createUrlError: null }),
      UpdatedCreateDescription: ({ value }) => $.evolve({ createDescription: value }),
      ToggledCreateEvent: ({ name, checked }) =>
        $.evolve({ createEvents: (events) => ({ ...events, [name]: checked }) }),
      ToggledCreateFamily: ({ family, checked }) =>
        $.evolve({ createEvents: (events) => withFamily(events, family, checked) }),
      ClickedCreateEndpoint: () => {
        if ($.model.creating) {
          return $.model
        }
        const events = nonEmptyEvents($.model.createEvents)
        const invalid = addressError($.model.createUrl)
        if (invalid !== undefined) {
          return $.evolve({ createUrlError: invalid, notice: null })
        }
        if (events === undefined) {
          return $.evolve({ notice: "Pick at least one event to send." })
        }
        return $.evolve({ creating: true, notice: null, failure: null }).run(
          CreateWebhookEndpoint.make({
            endpoint: {
              url: $.model.createUrl.trim(),
              events,
              ...($.model.createDescription.trim() === ""
                ? undefined
                : { description: $.model.createDescription.trim() })
            }
          })
        )
      },
      CreatedEndpoint: ({ secret }) =>
        $.evolve({
          creating: false,
          createdSecret: secret,
          createUrl: "",
          createDescription: "",
          notice: null
        }),
      FailedCreateEndpoint: ({ failure }) => $.evolve({ creating: false, failure }),
      ClickedCopySecret: ({ value }) => $.run(CopyWebhookSecret.make({ text: value })),
      CopiedSecret: () => $.evolve({ notice: "Signing secret copied." }),
      FailedCopySecret: () => $.evolve({ notice: "The clipboard is not available in this browser." }),
      OpenedEndpoint: ({ id }) => {
        const decoded = decodeWebhookId(id)
        return Option.isNone(decoded)
          ? $.evolve({ notice: "That endpoint could not be read." })
          : $.evolve({
              openId: id,
              sheetTab: "deliveries",
              endpoint: null,
              deliveries: [],
              editUrl: "",
              editDescription: "",
              editUrlError: null,
              editEvents: {},
              revealed: false,
              confirmRoll: false,
              expanded: null,
              notice: null,
              failure: null
            }).run(LoadWebhookEndpoint.make({ id: decoded.value }))
      },
      ClosedEndpoint: () =>
        $.evolve({
          openId: null,
          sheetTab: "deliveries",
          endpoint: null,
          deliveries: [],
          editUrl: "",
          editDescription: "",
          editUrlError: null,
          editEvents: {},
          revealed: false,
          confirmRoll: false,
          expanded: null,
          notice: null,
          failure: null
        }),
      SettledEndpoint: () => $.model,
      PickedSheetTab: ({ tab }) => $.evolve({ sheetTab: tab }),
      LoadedEndpoint: ({ endpoint, deliveries }) =>
        $.evolve({
          endpoint,
          deliveries,
          editUrl: endpoint.url,
          editDescription: endpoint.description ?? "",
          editEvents: recordOf(endpoint.events)
        }),
      FailedLoadEndpoint: ({ failure }) => $.evolve({ failure }),
      UpdatedUrl: ({ value }) => $.evolve({ editUrl: value, editUrlError: null }),
      UpdatedDescription: ({ value }) => $.evolve({ editDescription: value }),
      ToggledEditEvent: ({ name, checked }) =>
        $.evolve({ editEvents: (events) => ({ ...events, [name]: checked }) }),
      ToggledEditFamily: ({ family, checked }) =>
        $.evolve({ editEvents: (events) => withFamily(events, family, checked) }),
      ClickedSaveEndpoint: () => {
        if ($.model.endpoint === null) {
          return $.evolve({ notice: "This endpoint is not loaded yet." })
        }
        const events = nonEmptyEvents($.model.editEvents)
        const invalid = addressError($.model.editUrl)
        if (invalid !== undefined) {
          return $.evolve({ editUrlError: invalid, sheetTab: "settings", notice: null })
        }
        if (events === undefined) {
          return $.evolve({ notice: "Pick at least one event to send." })
        }
        return $.evolve({ notice: null, failure: null }).run(
          UpdateWebhookEndpoint.make({
            id: $.model.endpoint.id,
            request: {
              url: $.model.editUrl.trim(),
              description: $.model.editDescription.trim(),
              events
            }
          })
        )
      },
      SavedEndpoint: ({ endpoint }) =>
        $.evolve({
          endpoint,
          editUrl: endpoint.url,
          editDescription: endpoint.description ?? "",
          editEvents: recordOf(endpoint.events),
          notice: "Endpoint saved."
        }),
      ToggledEnabled: ({ checked }) => {
        if ($.model.endpoint === null) {
          return $.evolve({ notice: "This endpoint is not loaded yet." })
        }
        return $.evolve({ notice: null, failure: null }).run(
          UpdateWebhookEndpoint.make({
            id: $.model.endpoint.id,
            request: { enabled: checked }
          })
        )
      },
      ToggledSecretReveal: () => $.evolve({ revealed: (revealed) => !revealed }),
      ClickedRollSecret: () => $.evolve({ confirmRoll: true }),
      CancelledRollSecret: () => $.evolve({ confirmRoll: false }),
      SettledRollSecret: () => $.model,
      ConfirmedRollSecret: () => {
        if ($.model.endpoint === null) {
          return $.evolve({ notice: "This endpoint is not loaded yet." })
        }
        return $.evolve({ confirmRoll: false, notice: null, failure: null }).run(
          RollWebhookSecret.make({ id: $.model.endpoint.id })
        )
      },
      RolledSecret: ({ secret }) =>
        $.evolve({
          endpoint: (endpoint) => (endpoint === null ? null : { ...endpoint, secret }),
          revealed: true,
          notice: "New signing secret. The old one keeps working for 24 hours."
        }),
      ClickedTestEvent: () => {
        if ($.model.endpoint === null) {
          return $.evolve({ notice: "This endpoint is not loaded yet." })
        }
        return $.evolve({ notice: null, failure: null }).run(
          TestWebhookEndpoint.make({ id: $.model.endpoint.id })
        )
      },
      CompletedTestEvent: ({ delivery }) =>
        $.evolve({
          deliveries: (deliveries) => [delivery, ...deliveries.filter((entry) => entry.id !== delivery.id)],
          expanded: delivery.id,
          notice: "Test event queued."
        }),
      ClickedDelivery: ({ id }) =>
        $.evolve({ expanded: $.model.expanded === id ? null : id }),
      ClickedReplayDelivery: ({ id }) =>
        $.evolve({ notice: null, failure: null }).run(ReplayWebhookDelivery.make({ id })),
      CompletedReplayDelivery: ({ delivery }) =>
        $.evolve({
          deliveries: (deliveries) => [delivery, ...deliveries.filter((entry) => entry.id !== delivery.id)],
          expanded: delivery.id,
          notice: "Replay queued."
        }),
      FailedAction: ({ failure }) => $.evolve({ failure })
    }),
  head: () => [Head.title("Webhooks")],
  view: (h, model) => {
    const endpointGroup = (
      selected: Record<string, boolean>,
      onToggle: (name: string, checked: boolean) => WebhooksMessage,
      onFamily: (family: string, checked: boolean) => WebhooksMessage
    ) =>
      h.div.class("event-groups").children(
        familyOrder.flatMap(({ family, label, icon }) => {
          const names = eventsOfFamily(family)
          if (names.length === 0) {
            return []
          }
          const all = names.every((name) => selected[name] === true)
          return [
            h.div.key(family).class("event-group").children(
              h.div.class("event-group-head").children(
                Icon(h, { name: icon, size: 16 }),
                h.span.class("event-group-title").children(label),
                h.button
                  .class("ds-btn ds-btn-ghost ds-btn-sm")
                  .attr("type", "button")
                  .on("click", onFamily(family, !all))
                  .children(all ? "Clear all" : "Select all")
              ),
              h.div.class("ds-checks").children(
                names.map((name) =>
                  Checkbox(h, {
                    key: name,
                    props: {
                      label: name,
                      checked: selected[name] === true,
                      name,
                      disabled: false,
                      icon: eventIcon(name)
                    },
                    onEmit: ({ checked }) => onToggle(name, checked)
                  })
                )
              )
            )
          ]
        })
      )

    const deliveryRow = (delivery: typeof WebhookDelivery.Type) => {
      const expanded = model.expanded === delivery.id
      const canReplay = delivery.status === "failed" || delivery.status === "failing"
      return h.div.key(delivery.id).class("delivery").children(
        h.button
          .class("delivery-summary")
          .attr("type", "button")
          .attr("aria-expanded", String(expanded))
          .on("click", WebhooksPageMessage.ClickedDelivery({ id: delivery.id }))
          .children(
            Badge(h, deliveryStatusLabel(delivery), deliveryBadgeTone(delivery)),
            h.span.class("ds-cell-stack").children(
              h.span.class("ds-cell-title").children(delivery.eventType ?? "Unknown event"),
              h.span.class("ds-inline-meta").children(countLabel(delivery.attempts, "attempt"))
            ),
            h.span.class("ds-inline-meta").children(RelativeTime(h, delivery.createdAt))
          ),
        expanded
          ? h.div.class("delivery-detail").children(
              Facts(h, [
                ["State", delivery.status],
                [
                  "Last attempt",
                  delivery.lastAttemptAt === undefined
                    ? "Never"
                    : RelativeTime(h, delivery.lastAttemptAt)
                ],
                [
                  "Next retry",
                  delivery.nextRetryAt === undefined ? "None" : RelativeTime(h, delivery.nextRetryAt)
                ],
                ["Event", h.code.class("delivery-event-id").children(delivery.eventId)]
              ]),
              h.pre.class("delivery-response").children(
                delivery.lastResponseExcerpt ?? delivery.lastError ?? "No response body was recorded."
              ),
              canReplay
                ? h.div.class("delivery-actions").children(
                    IconButton(h, {
                      icon: "reload",
                      label: "Replay",
                      tooltip: "Replay this delivery"
                    }).on(
                      "click",
                      WebhooksPageMessage.ClickedReplayDelivery({ id: delivery.id })
                    )
                  )
                : undefined
            )
          : undefined
      )
    }

    const endpointSheet = () => {
      if (model.endpoint === null) {
        return h.div.class("stack").children(LoadingBlock(h, "Loading the endpoint…"))
      }
      const endpoint = model.endpoint
      const hasSecret = endpoint.secret !== undefined
      return Tabs(h, {
        label: "Endpoint",
        value: model.sheetTab,
        items: [
          { value: "deliveries" as const, label: "Deliveries", icon: "activity" },
          { value: "events" as const, label: "Events", icon: "webhooks" },
          { value: "settings" as const, label: "Settings", icon: "settingsSliders" }
        ],
        onPick: (tab) => WebhooksPageMessage.PickedSheetTab({ tab }),
        panels:
          model.sheetTab === "deliveries"
            ? h.div.class("stack").children(
                h.div.class("sheet-section-head").children(
                  h.h3.class("sheet-section-title").children("Deliveries"),
                  IconButton(h, {
                    icon: "activity",
                    label: "Send test event",
                    tooltip: "Send a signed test event"
                  }).on(
                    "click",
                    WebhooksPageMessage.ClickedTestEvent()
                  )
                ),
                h.p.class("ds-inline-meta").children(
                  "Sends a signed webhook.test event through the same path as a real delivery."
                ),
                model.deliveries.length === 0
                  ? h.p.class("ds-inline-meta").children("No deliveries yet.")
                  : h.div.class("delivery-list").children(model.deliveries.map(deliveryRow))
              )
            : model.sheetTab === "events"
              ? h.div.class("stack").children(
                  endpointGroup(
                    model.editEvents,
                    (name, checked) => WebhooksPageMessage.ToggledEditEvent({ name, checked }),
                    (family, checked) => WebhooksPageMessage.ToggledEditFamily({ family, checked })
                  )
                )
              : h.div.class("stack").children(
                  h.div.class("ds-form").children(
                    TextField(h, {
                      name: "endpoint-url",
                      label: "Endpoint address",
                      value: model.editUrl,
                      ...(model.editUrlError === null ? undefined : { invalid: model.editUrlError, revealInvalid: true }),
                      placeholder: "https://merchant.example/webhooks/zepay",
                      type: "url",
                      onInput: (value) => WebhooksPageMessage.UpdatedUrl({ value })
                    }),
                    TextField(h, {
                      name: "endpoint-description",
                      label: "Description",
                      value: model.editDescription,
                      placeholder: "Production endpoint",
                      optional: true,
                      onInput: (value) => WebhooksPageMessage.UpdatedDescription({ value })
                    }),
                    Switch(h, {
                      key: "enabled",
                      props: {
                        name: "enabled",
                        label: "Enabled",
                        checked: endpoint.status === "enabled"
                      },
                      onEmit: ({ checked }) => WebhooksPageMessage.ToggledEnabled({ checked })
                    })
                  ),
                  h.div.class("sheet-section").children(
                    h.div.class("sheet-section-head").children(
                      h.h3.class("sheet-section-title").children("Signing secret"),
                      h.div.class("ds-form-actions").children(
                        IconButton(h, {
                          icon: model.revealed ? "eyeOff" : "eye",
                          label: model.revealed ? "Hide" : "Reveal",
                          tooltip: model.revealed ? "Hide the signing secret" : "Reveal the signing secret",
                          variant: "ghost"
                        }).on("click", WebhooksPageMessage.ToggledSecretReveal()),
                        IconButton(h, {
                          icon: "copy",
                          label: "Copy",
                          tooltip: "Copy the signing secret",
                          variant: "ghost"
                        }).on(
                          "click",
                          WebhooksPageMessage.ClickedCopySecret({ value: endpoint.secret ?? "" })
                        ),
                        IconButton(h, {
                          icon: "reload",
                          label: "Roll secret",
                          tooltip: "Roll the signing secret"
                        }).on(
                          "click",
                          WebhooksPageMessage.ClickedRollSecret()
                        )
                      )
                    ),
                    h.code.class("secret-value").children(
                      hasSecret ? (model.revealed ? (endpoint.secret ?? "") : maskedSecret) : "Unavailable"
                    ),
                    h.p.class("ds-inline-meta").children(
                      "The old secret stays valid for 24 hours after a roll."
                    )
                  )
                )
      })
    }

    const createSheet = () =>
      model.createdSecret === null
        ? h.div.class("ds-form").children(
            TextField(h, {
              name: "new-endpoint-url",
              label: "Endpoint address",
              value: model.createUrl,
              ...(model.createUrlError === null ? undefined : { invalid: model.createUrlError, revealInvalid: true }),
              placeholder: "https://merchant.example/webhooks/zepay",
              type: "url",
              onInput: (value) => WebhooksPageMessage.UpdatedCreateUrl({ value })
            }),
            TextField(h, {
              name: "new-endpoint-description",
              label: "Description",
              value: model.createDescription,
              placeholder: "Production endpoint",
              optional: true,
              onInput: (value) => WebhooksPageMessage.UpdatedCreateDescription({ value })
            }),
            endpointGroup(
              model.createEvents,
              (name, checked) => WebhooksPageMessage.ToggledCreateEvent({ name, checked }),
              (family, checked) => WebhooksPageMessage.ToggledCreateFamily({ family, checked })
            ),
            h.div.class("ds-form-actions").children(
              Button(h, {
                label: "Create endpoint",
                variant: "primary",
                icon: "plus",
                loading: model.creating,
                disabled: model.creating
              }).on(
                "click",
                WebhooksPageMessage.ClickedCreateEndpoint()
              )
            )
          )
        : h.div.class("stack").children(
            h.div.class("secret-row").children(
              h.code.class("secret-value").children(model.createdSecret),
              IconButton(h, {
                icon: "copy",
                label: "Copy secret",
                tooltip: "Copy the signing secret"
              }).on(
                "click",
                WebhooksPageMessage.ClickedCopySecret({ value: model.createdSecret ?? "" })
              )
            ),
            h.p.class("ds-notice").attr("role", "status").children("Shown once. Store it now."),
            h.div.class("ds-form-actions").children(
              Button(h, { label: "Done", variant: "primary" }).on(
                "click",
                WebhooksPageMessage.ClosedCreate()
              )
            )
          )

    const endpointsPanel = AsyncResult.matchWithError(h.queries.endpoints, {
      onInitial: () => LoadingBlock(h, "Loading webhook endpoints…"),
      onError: (error) => FailureBlock(h, error),
      onDefect: (defect) => DefectBlock(h, defect),
      onSuccess: ({ value: page }) =>
        Section(h, {
          title: "Endpoints",
          subtitle: "Each endpoint receives its own signed deliveries",
          flush: true,
          actions: Button(h, { label: "Add endpoint", icon: "plus" }).on(
            "click",
            WebhooksPageMessage.OpenedCreate()
          ),
          children:
            page.data.length === 0
              ? EmptyState(h, {
                  title: "No endpoints",
                  hint: "Add one so events reach your server.",
                  icon: "webhooks",
                  action: Button(h, { label: "Add endpoint", icon: "plus", variant: "primary" }).on(
                    "click",
                    WebhooksPageMessage.OpenedCreate()
                  )
                })
              : h.table.class("ds-table").children(
                  h.thead.children(
                    h.tr.children(
                      h.th.children("Endpoint"),
                      h.th.children("Events"),
                      h.th.children("Status"),
                      h.th.children("Success · 24h")
                    )
                  ),
                  h.tbody.children(
                    page.data.map((endpoint) => {
                      const stats = endpoint.stats24h
                      const settled = stats === undefined ? 0 : stats.succeeded + stats.failed
                      return h.tr
                        .key(endpoint.id)
                        .class("row-clickable")
                        .on("click", WebhooksPageMessage.OpenedEndpoint({ id: endpoint.id }))
                        .children(
                          h.td.children(
                            h.div.class("ds-cell-stack").children(
                              h.span.class("ds-cell-title").children(endpoint.url),
                              h.span.class("ds-cell-meta").children(
                                IdChip(h, { key: endpoint.id, props: { value: endpoint.id, href: "" } })
                              )
                            )
                          ),
                          h.td.children(
                            Badge(h, countLabel(endpoint.events.length, "event"), "neutral")
                          ),
                          h.td.children(
                            Badge(
                              h,
                              endpoint.status === "enabled" ? "Enabled" : "Disabled",
                              connectorTone[endpoint.status]
                            )
                          ),
                          h.td.children(
                            stats === undefined || settled === 0
                              ? h.span.class("ds-inline-meta").children("No deliveries")
                              : h.span.class("ds-inline-meta").children(
                                  formatRate(stats.succeeded / settled)
                                )
                          )
                        )
                    })
                  )
                )
        })
    })

    const eventsPanel = AsyncResult.matchWithError(h.queries.events, {
      onInitial: () => LoadingBlock(h, "Loading the event feed…"),
      onError: (error) => FailureBlock(h, error),
      onDefect: (defect) => DefectBlock(h, defect),
      onSuccess: ({ value: page }) =>
        Section(h, {
          title: "Events",
          subtitle: "What Zepay has recorded for this merchant",
          flush: true,
          children:
            page.data.length === 0
              ? EmptyState(h, {
                  title: "No events yet",
                  hint: "Events appear as payments move.",
                  icon: "activity"
                })
              : h.table.class("ds-table ds-table-sm").children(
                  h.thead.children(
                    h.tr.children(
                      h.th.children("Event"),
                      h.th.children("Payment"),
                      h.th.children("Occurred")
                    )
                  ),
                  h.tbody.children(
                    page.data.map((event, index) =>
                      h.tr.key(`${event.eventId}-${index}`).children(
                        h.td.children(
                          h.div.class("ds-cell-main").children(
                            Icon(h, { name: eventIcon(event._tag), size: 16 }),
                            h.div.class("ds-cell-stack").children(
                              h.code.children(event._tag),
                              h.span.class("ds-inline-meta").children(` #${event.sequence}`)
                            )
                          )
                        ),
                        h.td.children(
                          IdChip(h, {
                            key: `${event.eventId}-${index}`,
                            props: {
                              value: event.intentId,
                              href: AppRoute.print(AppRoute.Payment({ params: { id: event.intentId } }))
                            }
                          })
                        ),
                        h.td.children(RelativeTime(h, event.occurredAt))
                      )
                    )
                  )
                )
        })
    })

    const heading =
      model.endpoint === null ? { host: "Endpoint", path: undefined } : splitUrl(model.endpoint.url)

    return h.div.class("page").children(
      model.notice === null ? undefined : h.p.class("ds-notice").attr("role", "status").children(model.notice),
      model.failure === null ? undefined : FailureBlock(h, model.failure),
      TabBar(h, {
        label: "Webhooks",
        value: model.tab,
        items: [
          { value: "endpoints", label: "Endpoints", icon: "webhooks" },
          { value: "events", label: "Events", icon: "activity" }
        ],
        onPick: (tab) => WebhooksPageMessage.PickedTab({ tab })
      }),
      h.div.class("ds-tabpanel").attr("role", "tabpanel").children(
        model.tab === "endpoints" ? endpointsPanel : eventsPanel
      ),
      model.createOpen
        ? Drawer(h, {
            key: "create-endpoint",
            open: true,
            title: model.createdSecret === null ? "Add endpoint" : "Endpoint created",
            subtitle:
              model.createdSecret === null
                ? "Choose the events this endpoint receives"
                : "Copy the signing secret before closing",
            onClose: () => WebhooksPageMessage.ClosedCreate(),
            onOpen: () => WebhooksPageMessage.SettledCreate(),
            onSettled: () => WebhooksPageMessage.SettledCreate(),
            body: createSheet()
          })
        : undefined,
      model.openId === null
        ? undefined
        : Drawer(h, {
            key: model.openId,
            open: true,
            title: heading.host,
            subtitle: heading.path,
            onClose: () => WebhooksPageMessage.ClosedEndpoint(),
            onOpen: () => WebhooksPageMessage.SettledEndpoint(),
            onSettled: () => WebhooksPageMessage.SettledEndpoint(),
            footer:
              model.sheetTab === "deliveries"
                ? undefined
                : [
                    Button(h, {
                      label: model.sheetTab === "events" ? "Save events" : "Save changes",
                      icon: "check",
                      variant: "primary"
                    }).on("click", WebhooksPageMessage.ClickedSaveEndpoint())
                  ],
            body: endpointSheet()
          }),
      model.confirmRoll
        ? ConfirmDialog(h, {
            key: "roll-secret",
            title: "Roll the signing secret?",
            body: "The new secret is shown once. The old secret keeps verifying deliveries for 24 hours, then stops.",
            confirm: "Roll secret",
            onCancel: WebhooksPageMessage.CancelledRollSecret(),
            onConfirm: WebhooksPageMessage.ConfirmedRollSecret(),
            onSettled: WebhooksPageMessage.SettledRollSecret()
          })
        : undefined
    )
  }
})

export const WebhooksPage = WebhooksPageNoDeps.pipe(
  Component.provide([
    ListWebhookEndpoints.layer,
    ListEvents.layer,
    CreateWebhookEndpoint.layer,
    CopyWebhookSecret.layer,
    LoadWebhookEndpoint.layer,
    UpdateWebhookEndpoint.layer,
    RollWebhookSecret.layer,
    TestWebhookEndpoint.layer,
    ReplayWebhookDelivery.layer
  ])
)
