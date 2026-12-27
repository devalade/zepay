import { Context, DateTime, Effect, Layer, Scheduler } from "effect"
import type { Cause } from "effect"
import { FetchHttpClient, HttpRouter, HttpServer } from "effect/http"
import { IdGenerator } from "@zepay/domain"
import { validateEnv } from "./env.ts"
import { ApiLayer } from "./http/api.ts"
import { traceLayer } from "./http/trace.ts"
import { archiveScheduledDay } from "./analytics/archive.ts"
import { sweepFraudCounts } from "./fraud/sweep.ts"
import { validateVaultKey } from "./vault/keys.ts"
import { startScheduledFlows } from "./workflows/start.ts"
import { startDailyReconciliation } from "./reconciliation/daily.ts"
import { settleProcessingPayouts } from "./payouts/maintenance.ts"
import { runSubscriptionMaintenance } from "./subscriptions/maintenance.ts"
import { handleQueue } from "./webhooks/queue.ts"
import { isRateRefreshRun, refreshRates } from "./rates/refresh.ts"
import { deliverPageShell } from "./page-shell.ts"
import { reportCause } from "./telemetry/errors.ts"
import { handlePageError } from "./telemetry/page-errors.ts"
import { handleScreen } from "./telemetry/screens.ts"
import { reporterOf } from "./telemetry/send.ts"
import { handleMediaRead, handleProductImageUpload } from "./http/media.ts"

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
  const layer = Layer.mergeAll(base, traceLayer(reporterOf(env)))
  const built = HttpRouter.toWebHandler(layer)
  // The global middleware's own requirements are satisfied by the router at
  // run time, so the handler is called with an empty context.
  const app: App = {
    handler: (request) => built.handler(request, Context.makeUnsafe<unknown>(new Map()))
  }
  cached = app
  return app
}

const jobFailed = (env: Env, what: string) => (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
  Effect.andThen(
    Effect.logError(`${what}: ${String(cause)}`),
    Effect.sync(() => reportCause(reporterOf(env), "job", cause))
  )

export { PaymentDO, PayoutDO, RouterStatsDO, VaultDO } from "./durable-objects.ts"
export { SubscriptionDO } from "./subscriptions/durable-object.ts"
export { ZepayWorkflow } from "./workflows/entry.ts"

export default {
  fetch: async (request: Request, env: Env): Promise<Response> => {
    await Effect.runPromise(validateEnv(env))
    await Effect.runPromise(validateVaultKey(env))
    const pageError = await handlePageError(request, env)
    if (pageError !== undefined) {
      return pageError
    }
    const screen = await handleScreen(request, env)
    if (screen !== undefined) {
      return screen
    }
    const uploaded = await handleProductImageUpload(request, env)
    if (uploaded !== undefined) {
      return uploaded
    }
    const media = await handleMediaRead(request, env)
    if (media !== undefined) {
      return media
    }
    const shell = await deliverPageShell(request, env.ASSETS)
    if (shell !== undefined) {
      return shell
    }
    return appFor(env).handler(request)
  },
  scheduled: async (controller: ScheduledController, env: Env): Promise<void> => {
    await Effect.runPromise(validateEnv(env))
    await Effect.runPromise(
      archiveScheduledDay(env, controller.scheduledTime).pipe(
        Effect.tap((day) => Effect.logInfo(`archived ${day.events} events to ${day.key}`)),
        Effect.catchCause(jobFailed(env, "event archive failed"))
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
      startDailyReconciliation(env, controller.scheduledTime).pipe(
        Effect.provide(IdGenerator.layer),
        Effect.tap((started) =>
          started === 0 ? Effect.void : Effect.logInfo(`reconciliation: ${started} runs started`)
        ),
        Effect.catchCause(jobFailed(env, "reconciliation start failed"))
      )
    )
    await Effect.runPromise(
      runSubscriptionMaintenance(env, controller.scheduledTime).pipe(
        Effect.tap((outcome) =>
          Effect.logInfo(
            `subscriptions: ${outcome.renewalsStarted} renewals started, ${outcome.remindersSent} reminders, ${outcome.ended} ended`
          )
        ),
        Effect.catchCause(jobFailed(env, "subscription sweep failed"))
      )
    )
    await Effect.runPromise(
      settleProcessingPayouts(env, controller.scheduledTime).pipe(
        Effect.tap((settled) =>
          settled === 0 ? Effect.void : Effect.logInfo(`payouts: ${settled} processing payouts asked about`)
        ),
        Effect.catchCause(jobFailed(env, "payout sweep failed"))
      )
    )
    await Effect.runPromise(
      sweepFraudCounts(env, controller.scheduledTime).pipe(
        Effect.catchCause(jobFailed(env, "fraud count sweep failed"))
      )
    )
  },
  queue: async (batch: MessageBatch<unknown>, env: Env): Promise<void> => {
    await handleQueue(batch, env)
  }
} satisfies ExportedHandler<Env>
