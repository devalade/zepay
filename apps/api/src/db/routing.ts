import { Effect, Schema } from "effect"
import { decodeRoutingConfig, defaultRoutingConfig } from "@zepay/core"
import type { RoutingConfig } from "@zepay/core"
import type { MerchantId } from "@zepay/domain"
import type { ValidationFailed } from "@zepay/domain"
import { first, run, statement } from "./d1.ts"

export interface RoutingConfigRow {
  readonly merchant_id: string
  readonly config_json: string
  readonly updated_at: string
}

export const routingConfigOf = (
  db: D1Database,
  merchantId: MerchantId
): Effect.Effect<RoutingConfig, ValidationFailed> =>
  Effect.gen(function* () {
    const row = yield* first<RoutingConfigRow>("routing_configs.byMerchant", () =>
      statement(db, "SELECT * FROM routing_configs WHERE merchant_id = ?", merchantId).all<RoutingConfigRow>()
    )
    if (row === undefined) {
      return defaultRoutingConfig
    }
    const parsed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(
      row.config_json
    ).pipe(Effect.orDie)
    return yield* decodeRoutingConfig(parsed)
  })

export const saveRoutingConfig = (
  db: D1Database,
  merchantId: MerchantId,
  config: RoutingConfig,
  updatedAt: string
): Effect.Effect<void> =>
  run("routing_configs.upsert", () =>
    statement(
      db,
      `INSERT INTO routing_configs (merchant_id, config_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (merchant_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
      merchantId,
      Schema.encodeSync(Schema.fromJsonString(Schema.Unknown))(config),
      updatedAt
    ).run()
  )
