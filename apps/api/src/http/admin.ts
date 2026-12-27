import { Clock, DateTime, Effect, Option, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import {
  RoutingConfig as WireRoutingConfig,
  isWebhookAddress,
  WebhookDeliveryEventName,
  WebhookEventName,
  webhookTestEventName,
  ZepayApi,
  taxonomyResponse
} from "@zepay/api-spec"
import type {
  RoutingSimulationRequest,
  WebhookDelivery as WireWebhookDelivery,
  WebhookEndpoint as WireWebhookEndpoint,
  WebhookEndpointStats
} from "@zepay/api-spec"
import type { Mutable } from "../optional.ts"
import {
  ConnectorAccountId as ConnectorAccountIdSchema,
  ConnectorAccountInUse,
  EventId as EventIdSchema,
  Forbidden,
  WebhookEndpointNotFound,
  IdGenerator,
  PaymentEvent as PaymentEventSchema,
  Timestamp as TimestampSchema,
  ValidationFailed,
  WebhookId as WebhookIdSchema,
  FraudRules as FraudRulesSchema,
  defaultFraudRules
} from "@zepay/domain"
import type { MerchantId, PaymentMethod as PaymentMethodType, TokenId } from "@zepay/domain"
import {
  CountryCode,
  RoutingCapabilities,
  decodeFraudRules,
  defaultRoutingConfig,
  decodeRoutingConfig,
  planRoute
} from "@zepay/core"
import type { RoutingAccount, RoutingConfig } from "@zepay/core"
import { firstProviderRecords } from "../telemetry/sellers.ts"
import { tellSecurity } from "../telemetry/security.ts"
import type { SecurityNews } from "../telemetry/security.ts"
import { reporterOf } from "../telemetry/send.ts"
import { definitionOf, missingFieldsOf, modeProblemOf, placedIn } from "@zepay/connectors"
import type { ConnectorCapabilities } from "@zepay/connectors"
import { requireConfirmation } from "../auth/confirmation.ts"
import { Bindings } from "../env.ts"
import { CurrentKeyMode, CurrentMerchant } from "@zepay/api-spec"
import type { ApiKeyMode, ConnectorName } from "@zepay/api-spec"
import { run } from "./payments.ts"
import { nowIso } from "../time.ts"
import { connectorOf } from "../connectors/registry.ts"
import { verifyKeys } from "../connectors/keys.ts"
import {
  accountById,
  deleteUnusedAccount,
  encodeCapabilities,
  encodeFeeSchedule,
  feeScheduleOf,
  insertAccount,
  listAccounts,
  toWireAccount,
  updateAccount
} from "../db/connector-accounts.ts"
import type { ConnectorAccountRow } from "../db/connector-accounts.ts"
import { routingConfigOf, saveRoutingConfig } from "../db/routing.ts"
import { fraudRulesOf, saveFraudRules } from "../db/fraud.ts"
import { openCredentials, sealCredentials, vaultKeyOf } from "../sealing.ts"
import { listEvents } from "../db/payments.ts"
import {
  deliveryById,
  deliveryEventById,
  endpointDeliveryStats,
  insertDelivery,
  insertNamedEvent,
  insertWebhookEndpoint,
  listDeliveries,
  listWebhookEndpoints,
  rollWebhookSecret,
  updateWebhookEndpoint,
  webhookEndpointById
} from "../db/webhooks.ts"
import type { WebhookDeliveryRow, WebhookEventRow } from "../db/webhooks.ts"
import { replayDelivery } from "../webhooks/replay.ts"
import { webhookEventNameOf } from "../webhooks/outbound.ts"
import { encodeDelivery } from "../webhooks/messages.ts"
import { previousSecretWindowMs } from "../webhooks/signing.ts"
import { decodeSnapshot, encodeAccountIds } from "../payments/protocol.ts"
import type { RouterStatsStub } from "../payments/protocol.ts"
import { overview } from "../analytics/overview.ts"

const decodeAccountId = Schema.decodeUnknownSync(ConnectorAccountIdSchema)
const decodeWebhookId = Schema.decodeUnknownSync(WebhookIdSchema)
const encodeTimestamp = Schema.encodeSync(TimestampSchema)

const vaultKey = (env: Env): Effect.Effect<string> =>
  Option.match(vaultKeyOf(env), {
    onNone: () =>
      Effect.die(new Error("VAULT_KEY is not configured, refusing to store connector credentials")),
    onSome: (value) => Effect.succeed(value)
  })

const providerNews = (what: string, did: string, row: ConnectorAccountRow): SecurityNews => ({
  what,
  severity: "info",
  body: `${did} ${row.connector} in ${row.mode}`,
  merchantId: row.merchant_id,
  alert: row.mode === "live",
  attributes: { "zepay.provider": row.connector, "zepay.mode": row.mode }
})

const wireConfig = (config: RoutingConfig): typeof WireRoutingConfig.Type => ({
  maxAttempts: config.maxAttempts,
  optimize: config.optimize
})

/** What is sent replaces what is stored field by field; an empty value removes the field. */
const mergeCredentials = (
  stored: Readonly<Record<string, string>>,
  sent: Readonly<Record<string, string>>
): Readonly<Record<string, string>> =>
  Object.fromEntries(Object.entries({ ...stored, ...sent }).filter(([, value]) => value !== ""))

/** The credentials to store for one mode, or why they cannot be. */
const credentialsFor = (
  kind: ConnectorName,
  mode: ApiKeyMode,
  credentials: Readonly<Record<string, string>>,
  /** False for an account saved before a field was asked for: it may still be changed without it. */
  complete: boolean
): Effect.Effect<Readonly<Record<string, string>>, ValidationFailed> => {
  const definition = definitionOf(kind)
  if (definition === undefined) {
    return Effect.succeed(credentials)
  }
  const [first, ...rest] = missingFieldsOf(definition, credentials, mode).flatMap(({ name, label, newAccounts }) =>
    complete || newAccounts !== true ? [{ path: ["credentials", name], message: `${label} is required` }] : []
  )
  if (first !== undefined) {
    return Effect.fail(new ValidationFailed({ issues: [first, ...rest] }))
  }
  const problem = modeProblemOf(definition, credentials, mode)
  return problem === undefined
    ? Effect.succeed(placedIn(definition, credentials, mode))
    : Effect.fail(new ValidationFailed({ issues: [{ path: ["credentials"], message: problem }] }))
}

/** The merchant's account in the mode the request is in. One from the other mode is not found. */
const accountHere = (db: D1Database, id: string) =>
  Effect.gen(function* () {
    const row = yield* accountById(db, yield* CurrentMerchant, decodeAccountId(id))
    return row === undefined || row.mode !== (yield* CurrentKeyMode)
      ? yield* Effect.fail(
          new ValidationFailed({ issues: [{ path: ["id"], message: "connector account was not found" }] })
        )
      : row
  })

export const ConnectorAccountsLive = HttpApiBuilder.group(ZepayApi, "connectorAccounts", (handlers) =>
  handlers
    .handle("list", () =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = 20
          const rows = yield* listAccounts(env.DB, merchantId, yield* CurrentKeyMode, limit + 1)
          const visible = rows.slice(0, limit)
          const last = visible.at(-1)
          const data = visible.map(toWireAccount)
          return rows.length > limit && last !== undefined
            ? { data, hasMore: true, nextCursor: last.id }
            : { data, hasMore: false }
        })
      )
    )
    .handle("create", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const keyMode = yield* CurrentKeyMode
          if (keyMode === "live" && payload.connector === "simulator") {
            return yield* Effect.fail(new Forbidden())
          }
          yield* requireConfirmation
          const credentials = yield* credentialsFor(payload.connector, keyMode, payload.credentials, true)
          const ids = yield* IdGenerator
          const at = yield* nowIso
          const key = yield* vaultKey(env)
          const connector = yield* connectorOf(payload.connector, credentials)
          yield* verifyKeys(connector)
          const row: ConnectorAccountRow = {
            id: payload.id ?? (yield* ids.connectorAccountId()),
            merchant_id: merchantId,
            mode: keyMode,
            connector: payload.connector,
            label: payload.label ?? null,
            status: payload.enabled === false ? "disabled" : "enabled",
            credentials_sealed: yield* sealCredentials(key, credentials),
            credentials_key_version: 1,
            capabilities_json: encodeCapabilities(connector.capabilities),
            fee_schedule_json: null,
            created_at: at,
            updated_at: at
          }
          if (!(yield* insertAccount(env.DB, row))) {
            return yield* Effect.fail(
              new ValidationFailed({ issues: [{ path: ["id"], message: "this id cannot be used" }] })
            )
          }
          reporterOf(env)(() => Effect.runPromise(firstProviderRecords(env.DB, row)))
          tellSecurity(env, providerNews("provider_connected", "A seller connected", row))
          return toWireAccount(row)
        })
      )
    )
    .handle("update", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const row = yield* accountHere(env.DB, params.id)
          const key = yield* vaultKey(env)
          let credentials: { readonly sealed: string; readonly capabilities: ConnectorCapabilities } | undefined
          if (payload.credentials !== undefined) {
            yield* requireConfirmation
            const merged = yield* credentialsFor(
              row.connector,
              row.mode,
              mergeCredentials(yield* openCredentials(key, row.credentials_sealed), payload.credentials),
              Object.values(payload.credentials).includes("")
            )
            const connector = yield* connectorOf(row.connector, merged)
            yield* verifyKeys(connector)
            credentials = {
              sealed: yield* sealCredentials(key, merged),
              capabilities: connector.capabilities
            }
          }
          const next: ConnectorAccountRow = {
            ...row,
            label: payload.label ?? row.label,
            status: payload.status ?? row.status,
            credentials_sealed: credentials?.sealed ?? row.credentials_sealed,
            capabilities_json:
              credentials === undefined
                ? row.capabilities_json
                : encodeCapabilities(credentials.capabilities),
            fee_schedule_json:
              payload.feeSchedule === undefined
                ? row.fee_schedule_json
                : encodeFeeSchedule(payload.feeSchedule),
            updated_at: yield* nowIso
          }
          yield* updateAccount(env.DB, next)
          if (credentials !== undefined) {
            tellSecurity(env, providerNews("provider_keys_changed", "A seller changed the keys of", next))
          }
          return toWireAccount(next)
        })
      )
    )
    .handle("remove", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* accountHere(env.DB, params.id)
          if (!(yield* deleteUnusedAccount(env.DB, merchantId, row.id))) {
            return yield* Effect.fail(new ConnectorAccountInUse())
          }
          return toWireAccount(row)
        })
      )
    )
    .handle("test", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const row = yield* accountHere(env.DB, params.id)
          const connector = yield* connectorOf(
            row.connector,
            yield* openCredentials(yield* vaultKey(env), row.credentials_sealed)
          )
          const startedAt = yield* Clock.currentTimeMillis
          const ok = yield* verifyKeys(connector).pipe(
            Effect.as(true),
            Effect.catchTag("ConnectorAuthFailed", () => Effect.succeed(false))
          )
          return {
            ok,
            checked: Option.isSome(connector.checkKeys),
            connector: row.connector,
            latencyMs: (yield* Clock.currentTimeMillis) - startedAt
          }
        })
      )
    )
)

const simulationMethod = (
  kind: "card" | "mobile_money" | "bank_transfer" | "wallet_redirect",
  ids: { readonly tokenId: () => Effect.Effect<TokenId> }
): Effect.Effect<PaymentMethodType> => {
  switch (kind) {
    case "card":
      return Effect.map(ids.tokenId(), (token) => ({ _tag: "card" as const, token }))
    case "mobile_money":
      return Effect.succeed({ _tag: "mobile_money", provider: "mtn", phoneNumber: "+2348000000000" })
    case "bank_transfer":
      return Effect.succeed({ _tag: "bank_transfer" })
    case "wallet_redirect":
      return Effect.succeed({ _tag: "wallet_redirect", provider: "simulator" })
  }
}

const simulation = (env: Env, merchantId: MerchantId, request: typeof RoutingSimulationRequest.Type) =>
  Effect.gen(function* () {
    const ids = yield* IdGenerator
    const config = yield* routingConfigOf(env.DB, merchantId)
    const rows = (yield* listAccounts(env.DB, merchantId, yield* CurrentKeyMode, 200)).filter((row) => row.status === "enabled")
    const accounts: ReadonlyArray<RoutingAccount> = yield* Effect.forEach(rows, (row) =>
      Schema.decodeUnknownEffect(Schema.fromJsonString(RoutingCapabilities))(row.capabilities_json).pipe(
        Effect.map((capabilities) => {
          const schedule = feeScheduleOf(row)
          return {
            connectorAccountId: row.id,
            enabled: true,
            capabilities,
            breaker: { _tag: "closed" as const, failures: [] },
            ...(schedule === undefined ? undefined : { feeSchedule: schedule })
          }
        }),
        Effect.orDie
      )
    )
    const stub: RouterStatsStub = env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId))
    const snapshot = decodeSnapshot(
      yield* Effect.promise(() =>
        stub.snapshot(encodeAccountIds(accounts.map((account) => account.connectorAccountId)))
      ).pipe(Effect.map(String))
    )
    const method = yield* simulationMethod(request.method, ids)
    const country = yield* Schema.decodeUnknownEffect(CountryCode)(request.country ?? "NG").pipe(
      Effect.orDie
    )
    const counts = new Map<string, number>()
    for (let index = 0; index < request.sampleSize; index += 1) {
      const paymentId = yield* ids.paymentId()
      const at = yield* DateTime.now
      const decision = yield* planRoute({
        config,
        payment: { paymentId, amount: request.amount, method, country, captureMode: "automatic" },
        accounts: accounts.map((account) => ({
          ...account,
          breaker: snapshot.breakers[account.connectorAccountId] ?? account.breaker
        })),
        stats: snapshot.stats,
        at
      }).pipe(Effect.orElseSucceed(() => undefined))
      const chosen = decision?.candidates.at(0)
      if (chosen !== undefined) {
        counts.set(chosen.connectorAccountId, (counts.get(chosen.connectorAccountId) ?? 0) + 1)
      }
    }
    const results = [...counts.entries()].map(([connectorAccountId, selections]) => ({
      connectorAccountId: decodeAccountId(connectorAccountId),
      selections,
      share: selections / request.sampleSize
    }))
    return { sampleSize: request.sampleSize, results }
  })

export const RoutingLive = HttpApiBuilder.group(ZepayApi, "routing", (handlers) =>
  handlers
    .handle("get", () =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          return wireConfig(yield* routingConfigOf(env.DB, merchantId).pipe(
            Effect.catch(() => Effect.succeed(defaultRoutingConfig))
          ))
        })
      )
    )
    .handle("put", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const engine = yield* decodeRoutingConfig(structuredClone(Schema.encodeSync(WireRoutingConfig)(payload)))
          yield* saveRoutingConfig(env.DB, merchantId, engine, yield* nowIso)
          return wireConfig(engine)
        })
      )
    )
    .handle("simulate", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          return yield* simulation(env, merchantId, payload)
        })
      )
    )
)

export const FraudLive = HttpApiBuilder.group(ZepayApi, "fraud", (handlers) =>
  handlers
    .handle("get", () =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          return yield* fraudRulesOf(env.DB, merchantId).pipe(
            Effect.catch(() => Effect.succeed(defaultFraudRules))
          )
        })
      )
    )
    .handle("put", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const rules = yield* decodeFraudRules(structuredClone(Schema.encodeSync(FraudRulesSchema)(payload)))
          yield* saveFraudRules(env.DB, merchantId, rules, yield* nowIso)
          return rules
        })
      )
    )
)

const invalidAddress = new ValidationFailed({
  issues: [
    {
      path: ["url"],
      message: "must be a full http or https address, without a user name or password"
    }
  ]
})

const endpointOf = (
  row: {
    readonly id: string
    readonly url: string
    readonly description: string | null
    readonly events_json: string
    readonly status: "enabled" | "disabled"
    readonly secret: string
    readonly created_at: string
  },
  extras: { readonly secret?: string; readonly stats24h?: WebhookEndpointStats } = {}
): typeof WireWebhookEndpoint.Type => {
  const base: Mutable<typeof WireWebhookEndpoint.Type> = {
    id: decodeWebhookId(row.id),
    url: row.url,
    events: Schema.decodeUnknownSync(Schema.NonEmptyArray(WebhookEventName))(JSON.parse(row.events_json)),
    status: row.status,
    createdAt: Schema.decodeUnknownSync(TimestampSchema)(row.created_at)
  }
  if (row.description !== null) {
    base.description = row.description
  }
  if (extras.secret !== undefined) {
    base.secret = extras.secret
  }
  if (extras.stats24h !== undefined) {
    base.stats24h = extras.stats24h
  }
  return base
}

const deliveryStatusOf = (row: WebhookDeliveryRow): WireWebhookDelivery["status"] => {
  if (row.status === "succeeded") {
    return "succeeded"
  }
  if (row.status === "failed") {
    return "failed"
  }
  return row.attempts > 0 ? "failing" : "pending"
}

const deliveryOf = (
  row: WebhookDeliveryRow,
  eventType: typeof WebhookDeliveryEventName.Type | undefined
): Mutable<WireWebhookDelivery> => {
  const base: Mutable<WireWebhookDelivery> = {
    id: row.id,
    endpointId: decodeWebhookId(row.endpoint_id),
    eventId: Schema.decodeUnknownSync(EventIdSchema)(row.event_id),
    status: deliveryStatusOf(row),
    attempts: row.attempts,
    createdAt: Schema.decodeUnknownSync(TimestampSchema)(row.created_at),
    updatedAt: Schema.decodeUnknownSync(TimestampSchema)(row.updated_at)
  }
  if (eventType !== undefined) {
    base.eventType = eventType
  }
  if (row.last_status_code !== null) {
    base.lastStatusCode = row.last_status_code
  }
  if (row.last_error !== null) {
    base.lastError = row.last_error
  }
  if (row.last_response_excerpt !== null) {
    base.lastResponseExcerpt = row.last_response_excerpt
  }
  if (row.last_attempt_at !== null) {
    base.lastAttemptAt = Schema.decodeUnknownSync(TimestampSchema)(row.last_attempt_at)
  }
  if (row.next_retry_at !== null) {
    base.nextRetryAt = Schema.decodeUnknownSync(TimestampSchema)(row.next_retry_at)
  }
  return base
}

const eventTypeOf = (stored: WebhookEventRow): typeof WebhookDeliveryEventName.Type | undefined => {
  if (stored.source === "named") {
    const named = Schema.decodeUnknownOption(WebhookDeliveryEventName)(stored.type ?? "")
    return Option.isSome(named) ? named.value : undefined
  }
  const event = Schema.decodeUnknownOption(PaymentEventSchema)(JSON.parse(stored.event_json))
  return Option.isSome(event) ? webhookEventNameOf(event.value) : undefined
}

const sinceYesterday = (at: string): string => new Date(Date.parse(at) - 86_400_000).toISOString()

const statsOf = (
  db: D1Database,
  merchantId: MerchantId,
  endpointId: string
): Effect.Effect<WebhookEndpointStats> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    const rows = yield* endpointDeliveryStats(db, merchantId, sinceYesterday(at))
    const row = rows.find((candidate) => candidate.endpoint_id === endpointId)
    return { succeeded: row?.succeeded ?? 0, failed: row?.failed ?? 0 }
  })

const statsMapOf = (
  db: D1Database,
  merchantId: MerchantId
): Effect.Effect<ReadonlyMap<string, WebhookEndpointStats>> =>
  Effect.gen(function* () {
    const at = yield* nowIso
    const rows = yield* endpointDeliveryStats(db, merchantId, sinceYesterday(at))
    return new Map(rows.map((row) => [row.endpoint_id, { succeeded: row.succeeded, failed: row.failed }]))
  })

export const WebhooksLive = HttpApiBuilder.group(ZepayApi, "webhooks", (handlers) =>
  handlers
    .handle("listEndpoints", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listWebhookEndpoints(env.DB, merchantId, limit + 1)
          const stats = yield* statsMapOf(env.DB, merchantId)
          const visible = rows.slice(0, limit)
          const last = visible.at(-1)
          const data = visible.map((row) => {
            const stat = stats.get(row.id)
            return stat === undefined ? endpointOf(row) : endpointOf(row, { stats24h: stat })
          })
          return rows.length > limit && last !== undefined
            ? { data, hasMore: true, nextCursor: last.id }
            : { data, hasMore: false }
        })
      )
    )
    .handle("createEndpoint", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          if (!isWebhookAddress(payload.url)) {
            return yield* invalidAddress
          }
          const ids = yield* IdGenerator
          const at = yield* nowIso
          const id = yield* ids.webhookId()
          const secret = `whsec_${crypto.randomUUID().replaceAll("-", "")}`
          yield* insertWebhookEndpoint(env.DB, {
            id,
            merchantId,
            url: payload.url.trim(),
            description: payload.description ?? null,
            events: [...payload.events],
            secret,
            at
          })
          const row = yield* webhookEndpointById(env.DB, merchantId, id)
          if (row === undefined) {
            return yield* Effect.die(new Error("webhook endpoint insert was not visible"))
          }
          return { endpoint: endpointOf(row, { stats24h: { succeeded: 0, failed: 0 } }), secret }
        })
      )
    )
    .handle("getEndpoint", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* webhookEndpointById(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* new WebhookEndpointNotFound({ endpointId: params.id })
          }
          const stats24h = yield* statsOf(env.DB, merchantId, row.id)
          return endpointOf(row, { secret: row.secret, stats24h })
        })
      )
    )
    .handle("updateEndpoint", ({ params, payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* webhookEndpointById(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* new WebhookEndpointNotFound({ endpointId: params.id })
          }
          if (payload.url !== undefined && !isWebhookAddress(payload.url)) {
            return yield* invalidAddress
          }
          const url = payload.url === undefined ? row.url : payload.url.trim()
          const description =
            payload.description === undefined
              ? row.description
              : payload.description.trim() === ""
                ? null
                : payload.description.trim()
          const events =
            payload.events === undefined
              ? Schema.decodeUnknownSync(Schema.NonEmptyArray(WebhookEventName))(JSON.parse(row.events_json))
              : payload.events
          const status =
            payload.enabled === undefined ? row.status : payload.enabled ? "enabled" : "disabled"
          yield* updateWebhookEndpoint(env.DB, {
            id: params.id,
            merchantId,
            url,
            description,
            events: [...events],
            status
          })
          const updated = yield* webhookEndpointById(env.DB, merchantId, params.id)
          if (updated === undefined) {
            return yield* Effect.die(new Error("webhook endpoint update was not visible"))
          }
          const stats24h = yield* statsOf(env.DB, merchantId, updated.id)
          return endpointOf(updated, { secret: updated.secret, stats24h })
        })
      )
    )
    .handle("rollSecret", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const row = yield* webhookEndpointById(env.DB, merchantId, params.id)
          if (row === undefined) {
            return yield* new WebhookEndpointNotFound({ endpointId: params.id })
          }
          const at = yield* nowIso
          const secret = `whsec_${crypto.randomUUID().replaceAll("-", "")}`
          yield* rollWebhookSecret(env.DB, {
            id: params.id,
            merchantId,
            secret,
            previousSecret: row.secret,
            previousSecretExpiresAt: new Date(Date.parse(at) + previousSecretWindowMs).toISOString()
          })
          return { secret }
        })
      )
    )
    .handle("testEndpoint", ({ params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const ids = yield* IdGenerator
          const at = yield* nowIso
          const endpoint = yield* webhookEndpointById(env.DB, merchantId, params.id)
          if (endpoint === undefined) {
            return yield* new WebhookEndpointNotFound({ endpointId: params.id })
          }
          const eventId = yield* ids.eventId()
          const deliveryId = yield* ids.webhookId()
          yield* insertNamedEvent(env.DB, {
            eventId,
            merchantId,
            type: webhookTestEventName,
            dataJson: JSON.stringify({
              endpointId: endpoint.id,
              message: "Test event from the Zepay console"
            }),
            at
          })
          const inserted = yield* insertDelivery(env.DB, {
            id: deliveryId,
            merchantId,
            endpointId: endpoint.id,
            eventId,
            at
          })
          if (!inserted) {
            return yield* Effect.die(new Error("a test delivery row was not inserted"))
          }
          yield* Effect.tryPromise({
            try: () => env.WEBHOOKS_OUT.send(encodeDelivery({ deliveryId })),
            catch: (cause) => new Error(`webhooks_out send failed: ${String(cause)}`)
          }).pipe(Effect.orDie)
          const stored = yield* deliveryById(env.DB, deliveryId)
          if (stored === undefined) {
            return yield* Effect.die(new Error("a test delivery row was not visible after insert"))
          }
          return deliveryOf(stored, webhookTestEventName)
        })
      )
    )
    .handle("listDeliveries", ({ params, query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const endpoint = yield* webhookEndpointById(env.DB, merchantId, params.id)
          if (endpoint === undefined) {
            return yield* new WebhookEndpointNotFound({ endpointId: params.id })
          }
          const limit = query.limit ?? 20
          const rows = yield* listDeliveries(env.DB, endpoint.id, limit + 1, query.cursor)
          const visible = rows.slice(0, limit)
          const data: Array<Mutable<WireWebhookDelivery>> = []
          for (const row of visible) {
            const stored = yield* deliveryEventById(env.DB, row.event_id)
            data.push(deliveryOf(row, stored === undefined ? undefined : eventTypeOf(stored)))
          }
          const last = visible.at(-1)
          return rows.length > limit && last !== undefined
            ? { data, hasMore: true, nextCursor: last.id }
            : { data, hasMore: false }
        })
      )
    )
    .handle("listEvents", ({ query }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const limit = query.limit ?? 20
          const rows = yield* listEvents(env.DB, merchantId, limit, query.cursor, query.q)
          const visible = rows.slice(0, limit)
          const last = visible.at(-1)
          const data = visible.map((row) =>
            Schema.decodeUnknownSync(PaymentEventSchema)(JSON.parse(row.event_json))
          )
          return rows.length > limit && last !== undefined
            ? { data, hasMore: true, nextCursor: last.event_id }
            : { data, hasMore: false }
        })
      )
    )
    .handle("replayDelivery", ({ headers, params }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const ids = yield* IdGenerator
          const row = yield* replayDelivery(
            env,
            merchantId,
            params.id,
            headers["Idempotency-Key"],
            yield* ids.webhookId(),
            yield* nowIso
          )
          const stored = yield* deliveryEventById(env.DB, row.event_id)
          return deliveryOf(row, stored === undefined ? undefined : eventTypeOf(stored))
        })
      )
    )
)

export const ErrorsLive = HttpApiBuilder.group(ZepayApi, "errors", (handlers) =>
  handlers.handle("taxonomy", () => Effect.succeed(taxonomyResponse))
)

export const AnalyticsLive = HttpApiBuilder.group(ZepayApi, "analytics", (handlers) =>
  handlers.handle("overview", ({ query }) =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const merchantId = yield* CurrentMerchant
        const to = query.to ?? (yield* DateTime.now)
        const from = query.from ?? DateTime.subtract(to, { days: 30 })
        const window = { from: encodeTimestamp(from), to: encodeTimestamp(to) }
        return { window: { from, to }, ...(yield* overview(env.DB, merchantId, yield* CurrentKeyMode, window)) }
      })
    )
  )
)
