/**
 * The physical names and bindings the Alchemy stack declares for one stage.
 *
 * `alchemy.run.ts` builds every resource from this module, and
 * `stack.test.ts` compares the `prod` view with `apps/api/wrangler.jsonc`.
 * Keeping the names here means the deploy and the drift test cannot disagree
 * about a binding, a class, a queue or a cron.
 */

export type DeploymentStage = "dev" | "prod"

export const isDeploymentStage = (value: string): value is DeploymentStage =>
  value === "dev" || value === "prod"

export interface DurableObjectSpec {
  readonly binding: string
  readonly className: string
  readonly storage: "sqlite"
}

export interface QueueProducerSpec {
  readonly binding: string
  readonly queue: string
}

export interface QueueConsumerSpec {
  readonly queue: string
  readonly batchSize: number
  readonly maxWaitTimeMs: number
  readonly maxRetries: number
  readonly deadLetterQueue?: string
}

export type WorkerSecret = "VAULT_KEY" | "VAULT_KEK" | "OPERATOR_TOKEN"

export const workerSecrets: ReadonlyArray<WorkerSecret> = ["VAULT_KEY", "VAULT_KEK", "OPERATOR_TOKEN"]

export interface StackSpec {
  readonly stage: DeploymentStage
  readonly host: string | null
  readonly workerName: string
  readonly secrets: ReadonlyArray<WorkerSecret>
  readonly compatibility: {
    readonly date: string
    readonly flags: ReadonlyArray<"nodejs_compat">
  }
  readonly crons: ReadonlyArray<string>
  readonly observability: { readonly enabled: boolean }
  readonly d1: {
    readonly binding: string
    readonly name: string
    readonly migrationsDir: string
  }
  readonly kv: { readonly binding: string; readonly title: string }
  readonly durableObjects: ReadonlyArray<DurableObjectSpec>
  readonly queues: {
    readonly names: {
      readonly pspEvents: string
      readonly pspEventsDlq: string
      readonly webhooksOut: string
      readonly webhooksDlq: string
    }
    readonly producers: ReadonlyArray<QueueProducerSpec>
    readonly consumers: ReadonlyArray<QueueConsumerSpec>
  }
  readonly r2: { readonly binding: string; readonly name: string }
  readonly media: { readonly binding: string; readonly name: string }
  readonly email: {
    readonly binding: string
    readonly sender: string
    readonly capture: boolean
  }
  readonly analytics: { readonly binding: string; readonly dataset: string }
  readonly workflow: {
    readonly binding: string
    readonly name: string
    readonly className: string
  }
  readonly assets: {
    readonly directory: string
    readonly runWorkerFirst: ReadonlyArray<string>
    readonly notFoundHandling: "single-page-application"
  }
}

const compatibilityDate = "2026-11-28"

const crons: ReadonlyArray<string> = ["10 0 * * *", "*/5 * * * *", "0 3 * * *"]

const durableObjects: ReadonlyArray<DurableObjectSpec> = [
  { binding: "PAYMENT", className: "PaymentDO", storage: "sqlite" },
  { binding: "PAYOUT", className: "PayoutDO", storage: "sqlite" },
  { binding: "ROUTER_STATS", className: "RouterStatsDO", storage: "sqlite" },
  { binding: "VAULT", className: "VaultDO", storage: "sqlite" },
  { binding: "SUBSCRIPTION", className: "SubscriptionDO", storage: "sqlite" }
]

const runWorkerFirst: ReadonlyArray<string> = [
  "/v1/*",
  "/admin/v1/*",
  "/auth/*",
  "/webhooks/*",
  "/openapi.json",
  "/health",
  "/docs/*",
  "/media/*",
  "/p/*",
  "/s/*"
]

/**
 * `prod` keeps the account-wide names `apps/api/wrangler.jsonc` declares, so
 * the vitest-pool-workers suite and the deployed Worker address the same
 * bindings. Every other stage gets a `-dev` suffix so a dev deploy can never
 * write into the production database, queues or bucket.
 */
export const physicalName = (base: string, stage: DeploymentStage): string =>
  stage === "prod" ? base : `${base}-dev`

export const stackSpecFor = (stage: DeploymentStage): StackSpec => {
  const pspEvents = physicalName("zepay-psp-events", stage)
  const pspEventsDlq = physicalName("zepay-psp-events-dlq", stage)
  const webhooksOut = physicalName("zepay-webhooks-out", stage)
  const webhooksDlq = physicalName("zepay-webhooks-dlq", stage)

  return {
    stage,
    host: stage === "prod" ? "zepay.zecreator.com" : null,
    workerName: physicalName("zepay-api", stage),
    secrets: workerSecrets,
    compatibility: { date: compatibilityDate, flags: ["nodejs_compat"] },
    crons,
    observability: { enabled: true },
    d1: {
      binding: "DB",
      name: physicalName("zepay", stage),
      migrationsDir: "apps/api/migrations"
    },
    kv: { binding: "CACHE", title: physicalName("zepay-cache", stage) },
    durableObjects,
    queues: {
      names: { pspEvents, pspEventsDlq, webhooksOut, webhooksDlq },
      producers: [
        { binding: "WEBHOOKS_OUT", queue: webhooksOut },
        { binding: "PSP_EVENTS", queue: pspEvents }
      ],
      consumers: [
        {
          queue: pspEvents,
          batchSize: 10,
          maxWaitTimeMs: 5000,
          maxRetries: 5,
          deadLetterQueue: pspEventsDlq
        },
        {
          queue: webhooksOut,
          batchSize: 10,
          maxWaitTimeMs: 5000,
          maxRetries: 5,
          deadLetterQueue: webhooksDlq
        },
        {
          queue: webhooksDlq,
          batchSize: 10,
          maxWaitTimeMs: 5000,
          maxRetries: 2
        }
      ]
    },
    r2: { binding: "EVENTS", name: physicalName("zepay-events", stage) },
    media: { binding: "MEDIA", name: physicalName("zepay-media", stage) },
    email: {
      binding: "EMAIL",
      sender: "no-reply@zepay.zecreator.com",
      // The dev stage keeps mail in the worker's outbox instead of sending it.
      capture: stage === "dev"
    },
    analytics: { binding: "METRICS", dataset: "zepay_metrics" },
    workflow: {
      binding: "FLOWS",
      name: physicalName("zepay-workflows", stage),
      className: "ZepayWorkflow"
    },
    assets: {
      directory: "dist/site",
      runWorkerFirst,
      notFoundHandling: "single-page-application"
    }
  }
}
