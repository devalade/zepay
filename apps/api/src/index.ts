import { Context, DateTime, Effect, Layer, Scheduler } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http"
import { validateEnv } from "./env.ts"
import { ApiLayer } from "./http/api.ts"
import { TraceLayer } from "./http/trace.ts"
import { archiveScheduledDay } from "./analytics/archive.ts"
import { validateVaultKey } from "./vault/keys.ts"
import { startScheduledFlows } from "./workflows/start.ts"
import { runSubscriptionMaintenance } from "./subscriptions/maintenance.ts"
import { handleQueue } from "./webhooks/queue.ts"
import { isRateRefreshRun, refreshRates } from "./rates/refresh.ts"

const SyncScheduler = Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))

type App = {
  readonly handler: (request: Request) => Promise<Response>
}

let cached: App | undefined

const appFor = (env: Env): App => {
  const existing = cached
  if (existing !== undefined) {
    return existing
  }
  const base = ApiLayer(env).pipe(
    Layer.provide(HttpServer.layerServices),
    Layer.provideMerge(SyncScheduler)
  )
  const layer = Layer.mergeAll(base, TraceLayer)
  const built = HttpRouter.toWebHandler(layer)
  // The global middleware's own requirements are satisfied by the router at
  // run time, so the handler is called with an empty context.
  const app: App = {
    handler: (request) => built.handler(request, Context.makeUnsafe<unknown>(new Map()))
  }
  cached = app
  return app
}

export { PaymentDO, RouterStatsDO, VaultDO } from "./durable-objects.ts"
export { SubscriptionDO } from "./subscriptions/durable-object.ts"
export { ZepayWorkflow } from "./workflows/entry.ts"

// `/p/:productId` and `/s/:token` each need one page shell for every id; the
// assets runtime has no per-prefix fallback, so the worker hands it the shell
// it would serve at that prefix.
const pageShellRequest = (request: Request, env: Env): Request | undefined => {
  const url = new URL(request.url)
  if (request.method !== "GET" || env.ASSETS === undefined) {
    return undefined
  }
  const shell = url.pathname.startsWith("/s/")
    ? "/s/index.html"
    : url.pathname.startsWith("/p/")
      ? "/p/index.html"
      : undefined
  return shell === undefined ? undefined : new Request(new URL(shell, url), request)
}

export default {
  fetch: async (request: Request, env: Env): Promise<Response> => {
    await Effect.runPromise(validateEnv(env))
    await Effect.runPromise(validateVaultKey(env))
    const shell = pageShellRequest(request, env)
    if (shell !== undefined && env.ASSETS !== undefined) {
      return env.ASSETS.fetch(shell)
    }
    return appFor(env).handler(request)
  },
  scheduled: async (controller: ScheduledController, env: Env): Promise<void> => {
    await Effect.runPromise(validateEnv(env))
    await Effect.runPromise(
      archiveScheduledDay(env, controller.scheduledTime).pipe(
        Effect.tap((day) => Effect.logInfo(`archived ${day.events} events to ${day.key}`)),
        Effect.catchCause((cause) => Effect.logError(`event archive failed: ${String(cause)}`))
      )
    )
    if (isRateRefreshRun(controller.scheduledTime)) {
      await Effect.runPromise(
        refreshRates(env, DateTime.fromDateUnsafe(new Date(controller.scheduledTime))).pipe(
          Effect.tap((refreshed) =>
            refreshed ? Effect.logInfo("exchange rates refreshed") : Effect.void
          ),
          Effect.provide(FetchHttpClient.layer)
        )
      )
    }
    await Effect.runPromise(startScheduledFlows(env, controller.scheduledTime))
    await Effect.runPromise(
      runSubscriptionMaintenance(env, controller.scheduledTime).pipe(
        Effect.tap((outcome) =>
          Effect.logInfo(
            `subscriptions: ${outcome.renewalsStarted} renewals started, ${outcome.remindersSent} reminders, ${outcome.ended} ended`
          )
        ),
        Effect.catchCause((cause) => Effect.logError(`subscription sweep failed: ${String(cause)}`))
      )
    )
  },
  queue: async (batch: MessageBatch<unknown>, env: Env): Promise<void> => {
    await handleQueue(batch, env)
  }
} satisfies ExportedHandler<Env>
