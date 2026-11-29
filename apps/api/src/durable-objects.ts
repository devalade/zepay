import { DurableObject } from "cloudflare:workers"
import type { ConnectorShape } from "@zepay/connectors"
import { connectorOf } from "./connectors/registry.ts"
import { openCredentials } from "./sealing.ts"
import { Effect, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { IdGenerator } from "@zepay/domain"
import { BreakerState, RoutingKey, routingKeyId } from "@zepay/core"
import type { BreakerState as BreakerStateType } from "@zepay/core"
import { execute } from "./payments/engine.ts"
import { makeStore } from "./payments/store.ts"
import { DoCommandSchema, decodeAccountIds, decodePatch, encodeSnapshot } from './payments/protocol.ts';
import type { DoCommand } from './payments/protocol.ts';
import { vaultKeyOf } from "./sealing.ts"
import type { ConnectorAccountRow } from "./db/connector-accounts.ts"

// Built connectors keep per-process state: the simulator holds its PSP world in
// memory and the refund sync adapters keep their status maps. One cache per
// isolate, keyed by account and its update stamp, so a DO eviction cannot lose
// the PSP side of a payment that is still in flight.
const connectors = new Map<string, ConnectorShape>()

const connectorForOf = (row: ConnectorAccountRow, vaultKey: string) => {
  const cacheKey = `${row.id}:${row.updated_at}`
  const cached = connectors.get(cacheKey)
  if (cached !== undefined) {
    return Effect.succeed(cached)
  }
  return Effect.map(
    Effect.flatMap(openCredentials(vaultKey, row.credentials_sealed), (credentials) =>
      connectorOf(row.connector, credentials)
    ),
    (connector) => {
      connectors.set(cacheKey, connector)
      return connector
    }
  )
}

const codecKey = Schema.toCodecJson(RoutingKey)
const codecBreaker = Schema.toCodecJson(BreakerState)

export class PaymentDO extends DurableObject<Env> {
  readonly #store = makeStore(this.ctx.storage)

  async execute(commandJson: string): Promise<string> {
    const command: DoCommand = Schema.decodeUnknownSync(DoCommandSchema)(JSON.parse(commandJson))
    const env = this.env
    const store = this.#store
    const vaultKey = Option.getOrElse(vaultKeyOf(env), () => "")
    const program = Effect.gen(function* () {
      const ids = yield* IdGenerator
      return yield* execute(
        {
          db: env.DB,
          store,
          metrics: env.METRICS,
          routerStats: (merchantId) => env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId)),
          ids,
          vaultKey,
          connectorFor: (row) => connectorForOf(row, vaultKey)
        },
        command
      )
    }).pipe(
      Effect.tapDefect((defect) =>
        Effect.logError(
          `payment do defect: ${String(defect)} ${defect instanceof Error ? (defect.stack ?? "") : ""}`
        )
      ),
      Effect.provide(IdGenerator.layer),
      Effect.provide(FetchHttpClient.layer)
    )
    const result = await Effect.runPromise(program)
    return JSON.stringify(result)
  }
}

type StatsRow = Record<string, SqlStorageValue> & {
  readonly key_id: string
  readonly key_json: string
  readonly alpha: number
  readonly beta: number
}

type BreakerRow = Record<string, SqlStorageValue> & {
  readonly state_json: string
}

export class RouterStatsDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS stats (key_id TEXT PRIMARY KEY, key_json TEXT NOT NULL, alpha REAL NOT NULL, beta REAL NOT NULL)"
    )
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS breakers (account_id TEXT PRIMARY KEY, state_json TEXT NOT NULL)"
    )
  }

  snapshot(accountIdsJson: string): Promise<string> {
    return Promise.resolve(this.#snapshot(accountIdsJson))
  }

  commit(patchJson: string): Promise<void> {
    this.#commit(patchJson)
    return Promise.resolve()
  }

  #snapshot(accountIdsJson: string): string {
    const sql = this.ctx.storage.sql
    const wanted = decodeAccountIds(accountIdsJson)
    const rows = sql.exec<StatsRow>("SELECT * FROM stats").toArray()
    const stats = rows
      .filter((row) => wanted.some((accountId) => row.key_id.startsWith(`${accountId}|`)))
      .map((row) => ({
        key: Schema.decodeUnknownSync(codecKey)(JSON.parse(row.key_json)),
        stats: { alpha: row.alpha, beta: row.beta }
      }))
    const breakers: Record<string, BreakerStateType> = {}
    for (const accountId of wanted) {
      const row = sql
        .exec<BreakerRow>("SELECT state_json FROM breakers WHERE account_id = ?", accountId)
        .toArray()
        .at(0)
      if (row !== undefined) {
        breakers[accountId] = Schema.decodeUnknownSync(codecBreaker)(JSON.parse(row.state_json))
      }
    }
    return encodeSnapshot({ stats, breakers })
  }

  #commit(patchJson: string): void {
    const sql = this.ctx.storage.sql
    const patch = decodePatch(patchJson)
    for (const stat of patch.stats) {
      sql.exec(
        `INSERT INTO stats (key_id, key_json, alpha, beta) VALUES (?, ?, ?, ?)
         ON CONFLICT (key_id) DO UPDATE SET alpha = excluded.alpha, beta = excluded.beta`,
        routingKeyId(stat.key),
        JSON.stringify(Schema.encodeSync(codecKey)(stat.key)),
        stat.stats.alpha,
        stat.stats.beta
      )
    }
    for (const [accountId, breaker] of Object.entries(patch.breakers)) {
      sql.exec(
        `INSERT INTO breakers (account_id, state_json) VALUES (?, ?)
         ON CONFLICT (account_id) DO UPDATE SET state_json = excluded.state_json`,
        accountId,
        JSON.stringify(Schema.encodeSync(codecBreaker)(breaker))
      )
    }
  }
}

export class VaultDO extends DurableObject<Env> {}
