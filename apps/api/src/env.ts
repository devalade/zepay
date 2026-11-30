import { Context, Effect, Layer, Predicate, Schema } from "effect"

const isObject = Predicate.isObject

const hasFunction = (value: unknown, key: string): boolean =>
  isObject(value) && key in value && Predicate.isFunction(value[key])

const binding = <A>(name: string, is: (value: unknown) => value is A) =>
  Schema.declare(is, { title: name, description: `The ${name} binding` })

const isD1Database = (value: unknown): value is D1Database => hasFunction(value, "prepare")

const isKvNamespace = (value: unknown): value is KVNamespace => hasFunction(value, "get")

const isR2Bucket = (value: unknown): value is R2Bucket => hasFunction(value, "put")

const isQueue = (value: unknown): value is Queue => hasFunction(value, "send")

const isAnalyticsDataset = (value: unknown): value is AnalyticsEngineDataset =>
  hasFunction(value, "writeDataPoint")

const isWorkflow = (value: unknown): value is Env["FLOWS"] => hasFunction(value, "create")

const isSender = (value: unknown): value is Env["EMAIL"] => hasFunction(value, "send")

const namespace = (name: string) => binding(name, (value): value is DurableObjectNamespace => hasFunction(value, "idFromName"))

// Every binding is read once at the edge, so a missing or wrong binding fails
// on the request instead of at the first call site that happens to touch it.
export const AppBindings = Schema.Struct({
  DB: binding("DB", isD1Database),
  CACHE: binding("CACHE", isKvNamespace),
  EVENTS: binding("EVENTS", isR2Bucket),
  MEDIA: binding("MEDIA", isR2Bucket),
  METRICS: binding("METRICS", isAnalyticsDataset),
  WEBHOOKS_OUT: binding("WEBHOOKS_OUT", isQueue),
  PSP_EVENTS: binding("PSP_EVENTS", isQueue),
  PAYMENT: namespace("PAYMENT"),
  PAYOUT: namespace("PAYOUT"),
  ROUTER_STATS: namespace("ROUTER_STATS"),
  FLOWS: binding("FLOWS", isWorkflow),
  EMAIL: binding("EMAIL", isSender)
})

export type AppBindings = typeof AppBindings.Type

export class Bindings extends Context.Service<Bindings, Env>()("@zepay/api/Bindings") {}

export const bindingsLayer = (env: Env): Layer.Layer<Bindings> => Layer.succeed(Bindings, env)

export const validateEnv = (env: Env): Effect.Effect<Env> =>
  Schema.decodeUnknownEffect(AppBindings)(env).pipe(
    Effect.map(() => env),
    Effect.orDie
  )
