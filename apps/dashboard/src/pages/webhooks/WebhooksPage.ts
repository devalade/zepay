import { webhookEventNames } from "@zepay/api-spec"
import { WebhookEndpointCreateRequest } from "@zepay/api-spec"
import type { WebhookEventName } from "@zepay/api-spec"
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge } from "#components/Badge"
import { DefectBlock, EmptyBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { KeyValue, PageHead, Sheet } from "#components/Sheet"
import { formatCount, formatMoment, shortId } from "#domain/money"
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
          return $.evolve({ notice: "An endpoint needs a URL." })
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
      PageHead(h, {
        title: "Webhooks",
        hint: "Endpoints, the events that produce deliveries, and a replay by delivery id."
      }),
      model.notice === null ? undefined : h.p.class("notice").attr("role", "status").children(model.notice),
      model.failure === null ? undefined : FailureBlock(h, model.failure),
      AsyncResult.matchWithError(h.queries.endpoints, {
        onInitial: () => LoadingBlock(h, "Loading webhook endpoints…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) =>
          h.div.class("stack").children(
            Sheet(h, {
              title: `${formatCount(page.data.length)} endpoints`,
              hint: "A disabled endpoint still records deliveries; it just stops sending them.",
              children:
                page.data.length === 0
                  ? EmptyBlock(h, "No endpoints", "Add one below so events reach your server.")
                  : h.table.class("table table-records").children(
                      h.thead.children(
                        h.tr.children(
                          h.th.children("URL"),
                          h.th.children("Events"),
                          h.th.children("Status"),
                          h.th.children("Created")
                        )
                      ),
                      h.tbody.children(
                        page.data.map((endpoint) =>
                          h.tr.key(endpoint.id).children(
                            h.td.attr("data-label", "URL").children(
                              h.div.children(
                                h.span.class("account-label").children(endpoint.url),
                                h.span.class("hint").children(endpoint.description ?? endpoint.id)
                              )
                            ),
                            h.td.attr("data-label", "Events").children(endpoint.events.join(", ")),
                            h.td
                              .attr("data-label", "Status")
                              .children(Badge(h, endpoint.status, connectorTone[endpoint.status])),
                            h.td.attr("data-label", "Created").children(formatMoment(endpoint.createdAt))
                          )
                        )
                      )
                    )
            }),
            model.secret === null
              ? undefined
              : Sheet(h, {
                  title: "Signing secret",
                  hint: "The API returns it once, at creation. Store it in your own secret manager.",
                  children: KeyValue(h, [["secret", model.secret]])
                }),
            Sheet(h, {
              title: "Add an endpoint",
              hint: "The endpoint receives a signed POST per event it subscribes to.",
              children: h.div.class("stack").children(
                h.div.class("form-row").children(
                  h.label.class("field field-wide").children(
                    h.span.children("URL"),
                    h.input
                      .attr("aria-label", "Endpoint URL")
                      .attr("type", "url")
                      .attr("placeholder", "https://merchant.example/webhooks/zepay")
                      .value(model.url)
                      .on("input", ({ value }) => WebhooksPageMessage.UpdatedUrl({ value }))
                  ),
                  h.label.class("field").children(
                    h.span.children("Description"),
                    h.input
                      .attr("aria-label", "Endpoint description")
                      .attr("type", "text")
                      .value(model.description)
                      .on("input", ({ value }) => WebhooksPageMessage.UpdatedDescription({ value }))
                  )
                ),
                h.div.class("checks").children(
                  webhookEventNames.map((name) =>
                    h.label.key(name).class("checkbox").children(
                      h.input
                        .attr("type", "checkbox")
                        .attr("aria-label", name)
                        .prop("checked", model.events[name] === true)
                        .on("change", ({ checked }) => WebhooksPageMessage.ToggledEvent({ name, checked })),
                      h.span.children(name)
                    )
                  )
                ),
                h.button
                  .class("btn btn-primary")
                  .attr("type", "button")
                  .on("click", WebhooksPageMessage.ClickedCreateEndpoint())
                  .children("Create endpoint")
              )
            }),
            h.div.attr("id", "replay").children(Sheet(h, {
              title: "Replay a delivery",
              hint: "The API replays by delivery id and does not list deliveries, so paste the id from your logs.",
              children: h.div.class("form-row").children(
                h.label.class("field").children(
                  h.span.children("Delivery id"),
                  h.input
                    .attr("aria-label", "Delivery id")
                    .attr("type", "text")
                    .attr("placeholder", "whd_…")
                    .value(model.deliveryId)
                    .on("input", ({ value }) => WebhooksPageMessage.UpdatedDeliveryId({ value }))
                ),
                h.button
                  .class("btn")
                  .attr("type", "button")
                  .on("click", WebhooksPageMessage.ClickedReplayDelivery())
                  .children("Replay"),
                model.replay === null
                  ? undefined
                  : h.p.class("notice").children(
                      `Replayed · ${model.replay.status} · ${formatCount(model.replay.attempts)} attempts`
                    )
              )
            })),
            AsyncResult.matchWithError(h.queries.events, {
              onInitial: () => LoadingBlock(h, "Loading the event feed…"),
              onError: (error) => FailureBlock(h, error),
              onDefect: (defect) => DefectBlock(h, defect),
              onSuccess: ({ value: page }) =>
                Sheet(h, {
                  title: "Event feed",
                  hint: "Every payment event, newest first. Each one fans out to the endpoints subscribed to it.",
                  children:
                    page.data.length === 0
                      ? EmptyBlock(h, "No events yet", "Events appear as payments move.")
                      : h.table.class("table table-records").children(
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
                                h.td.attr("data-label", "Event").children(
                                  h.code.children(event._tag),
                                  h.span.class("hint").children(` #${event.sequence}`)
                                ),
                                h.td.attr("data-label", "Payment").children(
                                  h.a
                                    .attr("href", AppRoute.print(AppRoute.Payment({ params: { id: event.intentId } })))
                                    .children(shortId(event.intentId))
                                ),
                                h.td.attr("data-label", "Occurred").children(formatMoment(event.occurredAt))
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
    ReplayWebhookDelivery.layer
  ])
)
