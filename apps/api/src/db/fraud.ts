import { DateTime } from "effect"
import { Effect, Schema } from "effect"
import { decodeFraudRules } from "@zepay/core"
import { FraudRules, defaultFraudRules } from "@zepay/domain"
import type {
  FraudCheckInput,
  FraudHistory,
  FraudRules as FraudRulesType,
  MerchantId,
  Timestamp,
  ValidationFailed
} from "@zepay/domain"
import { fraudVelocityKeys } from "@zepay/core"
import { first, run, statement } from "./d1.ts"

export interface FraudConfigRow {
  readonly merchant_id: string
  readonly config_json: string
  readonly updated_at: string
}

export const fraudRulesOf = (
  db: D1Database,
  merchantId: MerchantId
): Effect.Effect<FraudRulesType, ValidationFailed> =>
  Effect.gen(function* () {
    const row = yield* first<FraudConfigRow>("fraud_configs.byMerchant", () =>
      statement(db, "SELECT * FROM fraud_configs WHERE merchant_id = ?", merchantId).all<FraudConfigRow>()
    )
    if (row === undefined) {
      return defaultFraudRules
    }
    const parsed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(
      row.config_json
    ).pipe(Effect.orDie)
    return yield* decodeFraudRules(parsed)
  })

export const saveFraudRules = (
  db: D1Database,
  merchantId: MerchantId,
  rules: FraudRulesType,
  updatedAt: string
): Effect.Effect<void> =>
  run("fraud_configs.upsert", () =>
    statement(
      db,
      `INSERT INTO fraud_configs (merchant_id, config_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (merchant_id) DO UPDATE SET config_json = excluded.config_json, updated_at = excluded.updated_at`,
      merchantId,
      JSON.stringify(Schema.encodeSync(FraudRules)(rules)),
      updatedAt
    ).run()
  )

interface VelocityRow {
  readonly hour: number
  readonly day: number
}

const hourStartOf = (at: Timestamp): string => `${DateTime.formatIso(at).slice(0, 13)}:00:00.000Z`

const dayStartOf = (at: Timestamp): string => DateTime.formatIso(at).slice(0, 10)

/**
 * The counters are read before the current payment is counted, so a payment is
 * never part of its own velocity.
 */
export const fraudHistoryOf = (
  db: D1Database,
  merchantId: MerchantId,
  input: FraudCheckInput,
  at: Timestamp
): Effect.Effect<FraudHistory> =>
  Effect.gen(function* () {
    const hour = hourStartOf(at)
    const day = dayStartOf(at)
    const counts = yield* Effect.forEach(fraudVelocityKeys(input), (key) =>
      first<VelocityRow>("fraud_velocity.history", () =>
        statement(
          db,
          `SELECT
             COALESCE(SUM(CASE WHEN window_kind = 'hour' AND window_start = ? THEN count ELSE 0 END), 0) AS hour,
             COALESCE(SUM(CASE WHEN window_kind = 'day' AND window_start = ? THEN count ELSE 0 END), 0) AS day
           FROM fraud_velocity
           WHERE merchant_id = ? AND dimension = ? AND value = ?
             AND ((window_kind = 'hour' AND window_start = ?) OR (window_kind = 'day' AND window_start = ?))`,
          hour,
          day,
          merchantId,
          key.dimension,
          key.value,
          hour,
          day
        ).all<VelocityRow>()
      ).pipe(
        Effect.map((row) => ({
          dimension: key.dimension,
          value: key.value,
          hour: row?.hour ?? 0,
          day: row?.day ?? 0
        }))
      )
    )
    return counts
  })

const increment = (
  db: D1Database,
  merchantId: MerchantId,
  key: { readonly dimension: string; readonly value: string },
  windowKind: "hour" | "day",
  windowStart: string
): D1PreparedStatement =>
  statement(
    db,
    `INSERT INTO fraud_velocity (merchant_id, dimension, value, window_kind, window_start, count)
     VALUES (?, ?, ?, ?, ?, 1)
     ON CONFLICT (merchant_id, dimension, value, window_kind, window_start)
     DO UPDATE SET count = count + 1`,
    merchantId,
    key.dimension,
    key.value,
    windowKind,
    windowStart
  )

export const recordFraudVelocity = (
  db: D1Database,
  merchantId: MerchantId,
  input: FraudCheckInput,
  at: Timestamp
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const hour = hourStartOf(at)
    const day = dayStartOf(at)
    const keys = fraudVelocityKeys(input)
    if (keys.length === 0) {
      return
    }
    const statements = keys.flatMap((key) => [
      increment(db, merchantId, key, "hour", hour),
      increment(db, merchantId, key, "day", day)
    ])
    yield* run("fraud_velocity.increment", () => db.batch(statements))
  })
