import { Stack, Stage } from "alchemy"
import {
  AnalyticsEngine,
  D1,
  DurableObject,
  Email,
  KV,
  Queues,
  R2,
  Worker,
  Workflow,
  providers,
  state
} from "@alchemy.run/cloudflare"
import type { WorkerProps } from "@alchemy.run/cloudflare"
import { Redacted, String as Text, withDefault } from "effect/Config"
import { die, gen, orDie } from "effect/Effect"
import path from "node:path"
import { isDeploymentStage, stackSpecFor } from "./infra/stack-spec.ts"

const root = import.meta.dirname

export default Stack(
  "Zepay",
  {
    providers: providers(),
    state: state()
  },
  gen(function* () {
    const requestedStage = yield* Stage
    if (!isDeploymentStage(requestedStage)) {
      return yield* die(
        new Error(`Unknown stage "${requestedStage}"; Zepay deploys only the dev and prod stages.`)
      )
    }
    const spec = stackSpecFor(requestedStage)

    const database = yield* D1.Database("ZepayDatabase", {
      name: spec.d1.name,
      migrations: path.resolve(root, spec.d1.migrationsDir)
    })

    const cache = yield* KV.Namespace("Cache", {
      title: spec.kv.title
    })

    const events = yield* R2.Bucket("Events", {
      name: spec.r2.name
    })

    const media = yield* R2.Bucket("Media", {
      name: spec.media.name
    })

    const metrics = yield* AnalyticsEngine.Dataset("Metrics", {
      dataset: spec.analytics.dataset
    })

    const pspEvents = yield* Queues.Queue("PspEvents", {
      name: spec.queues.names.pspEvents
    })
    const pspEventsDlq = yield* Queues.Queue("PspEventsDlq", {
      name: spec.queues.names.pspEventsDlq
    })
    const webhooksOut = yield* Queues.Queue("WebhooksOut", {
      name: spec.queues.names.webhooksOut
    })
    const webhooksDlq = yield* Queues.Queue("WebhooksDlq", {
      name: spec.queues.names.webhooksDlq
    })

    // Optional: the log service that gets payment events and errors.
    const logService = yield* orDie(withDefault(Text("OTEL_EXPORTER_OTLP_ENDPOINT"), ""))
    const logKey = yield* orDie(withDefault(Text("OTEL_EXPORTER_OTLP_HEADERS"), ""))

    // Optional: the chat room that hears about security events.
    const alerts = yield* orDie(withDefault(Text("ALERT_WEBHOOK_URL"), ""))

    const workerProps: WorkerProps = {
      name: spec.workerName,
      workersDev: spec.stage === "dev",
      main: new URL("./apps/api/src/index.ts", import.meta.url).href,
      compatibility: {
        date: spec.compatibility.date,
        flags: [...spec.compatibility.flags]
      },
      observability: spec.observability,
      crons: [...spec.crons],
      assets: {
        directory: path.resolve(root, spec.assets.directory),
        notFoundHandling: spec.assets.notFoundHandling,
        runWorkerFirst: [...spec.assets.runWorkerFirst]
      },
      env: {
        DB: database,
        CACHE: cache,
        EVENTS: events,
        MEDIA: media,
        METRICS: metrics,
        WEBHOOKS_OUT: webhooksOut,
        PSP_EVENTS: pspEvents,
        PAYMENT: DurableObject("PAYMENT", {
          className: "PaymentDO",
          storage: "sqlite"
        }),
        PAYOUT: DurableObject("PAYOUT", {
          className: "PayoutDO",
          storage: "sqlite"
        }),
        ROUTER_STATS: DurableObject("ROUTER_STATS", {
          className: "RouterStatsDO",
          storage: "sqlite"
        }),
        EMAIL: Email.SendEmail("EMAIL"),
        MAIL_CAPTURE: spec.email.capture ? "1" : "0",
        PUBLIC_URL: spec.host === null ? "http://localhost:8787" : `https://${spec.host}`,
        VAULT: DurableObject("VAULT", {
          className: "VaultDO",
          storage: "sqlite"
        }),
        SUBSCRIPTION: DurableObject("SUBSCRIPTION", {
          className: "SubscriptionDO",
          storage: "sqlite"
        }),
        FLOWS: Workflow("FLOWS", {
          workflowName: spec.workflow.name,
          className: spec.workflow.className
        }),
        ...(logService === "" ? undefined : { OTEL_EXPORTER_OTLP_ENDPOINT: logService }),
        ...(logService === "" || logKey === ""
          ? undefined
          : { OTEL_EXPORTER_OTLP_HEADERS: Redacted("OTEL_EXPORTER_OTLP_HEADERS") }),
        ...(alerts === "" ? undefined : { ALERT_WEBHOOK_URL: Redacted("ALERT_WEBHOOK_URL") }),
        ...Object.fromEntries(spec.secrets.map((name) => [name, Redacted(name)]))
      }
    }
    if (spec.host !== null) {
      workerProps.domain = spec.host
    }
    const worker = yield* Worker("Api", workerProps)

    const settingsOf = (queueName: string) => {
      const consumer = spec.queues.consumers.find((entry) => entry.queue === queueName)
      return consumer === undefined
        ? undefined
        : {
            batchSize: consumer.batchSize,
            maxWaitTimeMs: consumer.maxWaitTimeMs,
            maxRetries: consumer.maxRetries
          }
    }

    const pspSettings = settingsOf(spec.queues.names.pspEvents)
    const webhooksSettings = settingsOf(spec.queues.names.webhooksOut)
    const dlqSettings = settingsOf(spec.queues.names.webhooksDlq)
    if (pspSettings === undefined || webhooksSettings === undefined || dlqSettings === undefined) {
      return yield* die(new Error("The stack spec is missing a queue consumer definition."))
    }

    yield* Queues.Consumer("PspEventsConsumer", {
      queueId: pspEvents.queueId,
      scriptName: worker.workerName,
      deadLetterQueue: pspEventsDlq.queueName,
      settings: pspSettings
    })

    yield* Queues.Consumer("WebhooksOutConsumer", {
      queueId: webhooksOut.queueId,
      scriptName: worker.workerName,
      deadLetterQueue: webhooksDlq.queueName,
      settings: webhooksSettings
    })

    yield* Queues.Consumer("WebhooksDlqConsumer", {
      queueId: webhooksDlq.queueId,
      scriptName: worker.workerName,
      settings: dlqSettings
    })

    return {
      stage: spec.stage,
      workerName: worker.workerName,
      url: worker.url,
      databaseName: database.databaseName,
      bucketName: events.bucketName,
      workflowName: spec.workflow.name
    }
  })
)
