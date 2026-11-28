import { Effect, Layer, Scheduler } from "effect"
import { HttpRouter, HttpServer } from "effect/http"
import { HttpApi, HttpApiBuilder } from "effect/http-api"
import { SystemGroup } from "@zepay/api-spec"
import type { HealthResponse } from "@zepay/api-spec"

const VERSION = "0.0.0"

const SyncScheduler = Layer.succeed(
  Scheduler.Scheduler,
  new Scheduler.MixedScheduler("sync")
)

// The worker serves the health group until the v1 groups get their handlers.
const HealthApi = HttpApi.make("Zepay").add(SystemGroup)

const SystemLive = HttpApiBuilder.group(HealthApi, "system", (handlers) =>
  handlers.handle("health", () =>
    Effect.succeed({ ok: true, version: VERSION } satisfies HealthResponse)
  )
)

const HttpLive = HttpApiBuilder.layer(HealthApi).pipe(
  Layer.provide(SystemLive),
  Layer.provide(HttpServer.layerServices),
  Layer.provideMerge(SyncScheduler)
)

const app = HttpRouter.toWebHandler(HttpLive)

export { PaymentDO, RouterStatsDO, VaultDO } from "./durable-objects.ts"
export { ZepayWorkflow } from "./workflows.ts"

export default {
  fetch: (request: Request) => app.handler(request)
} satisfies ExportedHandler<Env>
