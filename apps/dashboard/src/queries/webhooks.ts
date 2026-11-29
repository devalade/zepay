import { WebhookEndpointPage, cursorQuery } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { WebhooksTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

type WebhookEndpointPageBody = typeof WebhookEndpointPage.Type

export class ListWebhookEndpoints extends Query.Service<ListWebhookEndpoints>()(
  "dashboard/ListWebhookEndpoints",
  {
    args: cursorQuery,
    success: WebhookEndpointPage,
    error: ZepayFailure,
    staleTime: "10 seconds",
    tags: [WebhooksTag]
  }
) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (query): Effect.Effect<WebhookEndpointPageBody, ZepayFailure> => zepay.webhooks.listEndpoints(query)
    })
  )
}
