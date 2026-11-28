import { Effect, Layer, Scheduler } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { ZepayApi } from "@zepay/api-spec"

const VERSION = "0.0.0"

const SyncScheduler = Layer.succeed(
  Scheduler.Scheduler,
  new Scheduler.MixedScheduler("sync")
)

const SystemLive = HttpApiBuilder.group(ZepayApi, "system", (handlers) =>
  handlers.handle("health", () => Effect.succeed({ ok: true as const, version: VERSION }))
)

const HttpLive = HttpApiBuilder.layer(ZepayApi).pipe(
  Layer.provide(SystemLive),
  Layer.provide(HttpServer.layerServices),
  Layer.provideMerge(SyncScheduler)
)

const app = HttpRouter.toWebHandler(HttpLive)

export default {
  fetch: (request: Request) => app.handler(request)
} satisfies ExportedHandler<Env>
