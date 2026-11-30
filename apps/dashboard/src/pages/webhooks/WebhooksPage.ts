import { webhookEventNames } from "@zepay/api-spec"
import { WebhookEndpointCreateRequest } from "@zepay/api-spec"
import type { WebhookEventName } from "@zepay/api-spec"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import {
  Badge,
  Button,
  Checkbox,
  countLabel,
  EmptyState,
  IdChip,
  Icon,
  RelativeTime,
  Section,
  TextField
} from "@zepay/ui"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { eventIcon } from "#domain/events"
import { connectorTone } from "#domain/tone"
import { WebhooksTag } from "#domain/tags"
import { ListEvents } from "#queries/payments"
import { ListWebhookEndpoints } from "#queries/webhooks"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute } from "../../routes.ts"

export const WebhooksPageMessage = UiSchema.TaggedEnum({
  UpdatedUrl: { value: Schema.String },
  UpdatedDescription: { value: Schema.String },
  ToggledEvent: { name: Schema.String, checked: Schema.Boolean },
  ClickedCreateEndpoint: {},
  CompletedCreateEndpoint: { secret: Schema.String },
  FailedCreateEndpoint: { failure: ZepayFailure },
  UpdatedDeliveryId: { value: Schema.String },
  ClickedCopySecret: { value: Schema.String },
  CopiedSecret: {},
  FailedCopySecret: {},
  ClickedReplayDelivery: {},
  CompletedReplayDelivery: { deliveries: Schema.NullOr(Schema.Struct({ attempts: Schema.Int, status: Schema.String })) },
  FailedReplayDelivery: { failure: ZepayFailure }
})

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
            onSuccess: (created) => WebhooksPageMessage.CompletedCreateEndpoint({ secret: created.secret }),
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
            onSuccess: (delivery) =>
              WebhooksPageMessage.CompletedReplayDelivery({
                deliveries: { attempts: delivery.attempts, status: delivery.status }
              }),
            onFailure: (failure) => WebhooksPageMessage.FailedReplayDelivery({ failure })
          })
        )
    })
  )
}

export const WebhooksPageNoDeps = Html.component({
  name: "WebhooksPage",
  model: Schema.Struct({
    url: Schema.String,
    description: Schema.String,
    events: Schema.Record(Schema.String, Schema.Boolean),
    deliveryId: Schema.String,
    secret: Schema.NullOr(Schema.String),
    replay: Schema.NullOr(Schema.Struct({ attempts: Schema.Int, status: Schema.String })),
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
    url: "",
    description: "",
    events: { "payment.succeeded": true, "payment.failed": true },
    deliveryId: "",
    secret: null,
    replay: null,
    notice: null,
    failure: null
  }),
  update: ($, message) =>
    WebhooksPageMessage.match(message, {
      UpdatedUrl: ({ value }) => $.evolve({ url: value }),
      UpdatedDescription: ({ value }) => $.evolve({ description: value }),
      ToggledEvent: ({ name, checked }) =>
        $.evolve({ events: (events) => ({ ...events, [name]: checked }) }),
      ClickedCreateEndpoint: () => {
        const selected = webhookEventNames.filter((name) => $.model.events[name] === true)
        const [first, ...rest] = selected
        if ($.model.url.trim() === "") {
          return $.evolve({ notice: "Add an endpoint address." })
        }
        if (first === undefined) {
          return $.evolve({ notice: "Pick at least one event to send." })
        }
        const events: [WebhookEventName, ...Array<WebhookEventName>] = [first, ...rest]
        return $.evolve({ notice: null, failure: null, secret: null }).run(
          CreateWebhookEndpoint.make({
            endpoint: {
              url: $.model.url.trim(),
              events,
              ...($.model.description.trim() === "" ? undefined : { description: $.model.description.trim() })
            }
          })
        )
      },
      CompletedCreateEndpoint: ({ secret }) =>
        $.evolve({ notice: "Endpoint created. Copy the signing secret now.", secret, url: "", description: "" }),
      FailedCreateEndpoint: ({ failure }) => $.evolve({ failure }),
      UpdatedDeliveryId: ({ value }) => $.evolve({ deliveryId: value }),
      ClickedCopySecret: ({ value }) => $.run(CopyWebhookSecret.make({ text: value })),
      CopiedSecret: () => $.evolve({ notice: "Signing secret copied." }),
      FailedCopySecret: () => $.evolve({ notice: "The clipboard is not available in this browser." }),
      ClickedReplayDelivery: () =>
        $.model.deliveryId.trim() === ""
          ? $.evolve({ notice: "Paste a delivery id to replay it." })
          : $.evolve({ replay: null, failure: null }).run(
              ReplayWebhookDelivery.make({ id: $.model.deliveryId.trim() })
            ),
      CompletedReplayDelivery: ({ deliveries }) => $.evolve({ replay: deliveries, notice: null }),
      FailedReplayDelivery: ({ failure }) => $.evolve({ failure })
    }),
  head: () => [Head.title("Webhooks")],
  view: (h, model) =>
    h.div.class("page").children(
      model.notice === null ? undefined : h.p.class("ds-notice").attr("role", "status").children(model.notice),
      model.failure === null ? undefined : FailureBlock(h, model.failure),
      AsyncResult.matchWithError(h.queries.endpoints, {
        onInitial: () => LoadingBlock(h, "Loading webhook endpoints…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) =>
          h.div.class("stack").children(
            Section(h, {
              title: "Endpoints",
              subtitle: "Disabled endpoints stop receiving events",
              flush: true,
              children:
                page.data.length === 0
                  ? EmptyState(h, {
                      title: "No endpoints",
                      hint: "Add one below so events reach your server.",
                      icon: "webhooks"
                    })
                  : h.table.class("ds-table").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("Endpoint"),
                          h.th.children("Events"),
                          h.th.children("Status"),
                          h.th.children("Created")
                        )
                      ),
                      h.tbody.children(
                        page.data.map((endpoint) =>
                          h.tr.key(endpoint.id).children(
                            h.td.children(
                              h.div.class("ds-cell-stack").children(
                                h.span.class("ds-cell-title").children(endpoint.url),
                                h.span.class("ds-cell-meta").children(
                                  IdChip(h, { key: endpoint.id, props: { value: endpoint.id, href: "" } })
                                )
                              )
                            ),
                            h.td.children(
                              h.span.class("ds-inline-meta").children(endpoint.events.join(", "))
                            ),
                            h.td.children(Badge(h, endpoint.status, connectorTone[endpoint.status])),
                            h.td.children(RelativeTime(h, endpoint.createdAt))
                          )
                        )
                      )
                    )
            }),
            model.secret === null
              ? undefined
              : Section(h, {
                  title: "Signing secret",
                  subtitle: "Shown only now",
                  children: h.div.class("secret-row").children(
                    h.code.class("secret-value").children(model.secret),
                    Button(h, {
                      label: "Copy secret",
                      size: "sm",
                      icon: "copy"
                    }).on("click", WebhooksPageMessage.ClickedCopySecret({ value: model.secret })),
                    h.span.class("ds-inline-meta").children(
                      "Store it safely. It will not be shown again."
                    )
                  )
                }),
            Section(h, {
              title: "Add an endpoint",
              children: h.div.class("ds-form").children(
                h.div.class("ds-form-row").children(
                  TextField(h, {
                    name: "endpoint-url",
                    label: "Endpoint address",
                    value: model.url,
                    placeholder: "https://merchant.example/webhooks/zepay",
                    type: "url",
                    onInput: (value) => WebhooksPageMessage.UpdatedUrl({ value })
                  }),
                  TextField(h, {
                    name: "endpoint-description",
                    label: "Description",
                    value: model.description,
                    placeholder: "Production endpoint",
                    optional: true,
                    onInput: (value) => WebhooksPageMessage.UpdatedDescription({ value })
                  })
                ),
                h.div.class("ds-checks").children(
                  webhookEventNames.map((name) =>
                    Checkbox(h, {
                      key: name,
                      props: {
                        label: name,
                        checked: model.events[name] === true,
                        name,
                        disabled: false,
                        icon: eventIcon(name)
                      },
                      onEmit: ({ checked }) => WebhooksPageMessage.ToggledEvent({ name, checked })
                    })
                  )
                ),
                h.div.class("ds-form-actions").children(
                  Button(h, {
                    label: "Create endpoint",
                    variant: "primary",
                    icon: "plus"
                  }).on("click", WebhooksPageMessage.ClickedCreateEndpoint())
                )
              )
            }),
            h.div.attr("id", "replay").children(
              Section(h, {
                title: "Replay a delivery",
                children: h.div.class("ds-form").children(
                  h.div.class("ds-form-row").children(
                    TextField(h, {
                      name: "delivery-id",
                      label: "Delivery id",
                      value: model.deliveryId,
                      placeholder: "whd_…",
                      mono: true,
                      onInput: (value) => WebhooksPageMessage.UpdatedDeliveryId({ value })
                    })
                  ),
                  h.div.class("ds-form-actions").children(
                    Button(h, { label: "Replay", icon: "reload" }).on(
                      "click",
                      WebhooksPageMessage.ClickedReplayDelivery()
                    ),
                    model.replay === null
                      ? undefined
                      : h.span.class("ds-inline-meta").children(
                          `Replayed · ${model.replay.status} · ${countLabel(model.replay.attempts, "attempt")}`
                        )
                  )
                )
              })
            ),
            AsyncResult.matchWithError(h.queries.events, {
              onInitial: () => LoadingBlock(h, "Loading the event feed…"),
              onError: (error) => FailureBlock(h, error),
              onDefect: (defect) => DefectBlock(h, defect),
              onSuccess: ({ value: page }) =>
                Section(h, {
                  title: "Event feed",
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
                            page.data.slice(0, 12).map((event) =>
                              h.tr.key(event.eventId).children(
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
                                    key: event.eventId,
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
          )
      })
    )
})

export const WebhooksPage = WebhooksPageNoDeps.pipe(
  Component.provide([
    ListWebhookEndpoints.layer,
    ListEvents.layer,
    CreateWebhookEndpoint.layer,
    CopyWebhookSecret.layer,
    ReplayWebhookDelivery.layer
  ])
)
