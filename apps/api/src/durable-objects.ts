import { DurableObject } from "cloudflare:workers"
import { Effect, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { IdGenerator } from "@zepay/domain"
import { BreakerState, RoutingKey, routingKeyId } from "@zepay/core"
import type { BreakerState as BreakerStateType } from "@zepay/core"
import { execute } from "./payments/engine.ts"
import { makeStore } from "./payments/store.ts"
import { executePayout } from "./payouts/engine.ts"
import { makePayoutStore, PayoutDoCommandSchema } from "./payouts/store.ts"
import { DoCommandSchema, decodeAccountIds, decodePatch, encodeSnapshot } from './payments/protocol.ts';
import type { DoCommand } from './payments/protocol.ts';
import { vaultKeyOf } from "./sealing.ts"
import { connectorForRow } from "./connectors/cache.ts"
import { fraudProviderOf } from "./fraud/registry.ts"
import { Card } from "./vault/card.ts"
import { decodeSealed, encodeSealed, envelopeKey, open, seal } from "./vault/envelope.ts"
import { kekOf, vaultKeyVersion } from "./vault/keys.ts"
import {
  DetokenizeCommand,
  DetokenizeResult,
  TokenizeCommand,
  TokenizeResult
} from "./vault/protocol.ts"
import { applyPspEvent } from "./webhooks/apply.ts"
import { decodePspEventJson } from "./webhooks/messages.ts"
import { settleSubscriptionPayment } from "./subscriptions/service.ts"
import { nowIso } from "./time.ts"

const codecKey = Schema.toCodecJson(RoutingKey)
const codecBreaker = Schema.toCodecJson(BreakerState)
const fraudProvider = fraudProviderOf()

export class PaymentDO extends DurableObject<Env> {
  readonly #store = makeStore(this.ctx.storage)

  /**
   * One command at a time per payment. The idempotency read and the write that
   * follows a connector call would otherwise straddle the await, so a duplicate
   * command could take a second hold, capture or refund while the first is at
   * the PSP. Holding the gate makes the read-then-act section atomic, and the
   * duplicate then finds the stored response and replays it.
   */
  async execute(commandJson: string): Promise<string> {
    return this.ctx.blockConcurrencyWhile(async () => {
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
            connectorFor: (row) => connectorForRow(row, vaultKey),
            fraudProvider,
            webhooksOut: env.WEBHOOKS_OUT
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
    })
  }

  /**
   * The inbound queue hands a verified provider event to this payment's DO.
   * Both paths share one store, so a webhook and an API command serialize on
   * the same event log.
   */
  async applyEvent(messageJson: string): Promise<string> {
    const message = decodePspEventJson(messageJson)
    const env = this.env
    const store = this.#store
    const sql = this.ctx.storage.sql
    const vaultKey = Option.getOrElse(vaultKeyOf(env), () => "")
    const program = Effect.gen(function* () {
      const ids = yield* IdGenerator
      return yield* applyPspEvent(
        {
          deps: {
            db: env.DB,
            store,
            routerStats: (merchantId) => env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId)),
            ids,
            vaultKey,
            connectorFor: (row) => connectorForRow(row, vaultKey),
            fraudProvider,
            metrics: env.METRICS,
            webhooksOut: env.WEBHOOKS_OUT
          },
          sql,
          onSettled: (intent) =>
            settleSubscriptionPayment(env, intent).pipe(
              Effect.catch((error) =>
                Effect.logWarning(
                  `subscription settlement for ${intent.id} failed: ${error._tag}`
                )
              ),
              Effect.asVoid
            )
        },
        message,
        yield* nowIso
      )
    }).pipe(
      Effect.tapDefect((defect) =>
        Effect.logError(
          `payment do defect applying a webhook: ${String(defect)} ${defect instanceof Error ? (defect.stack ?? "") : ""}`
        )
      ),
      Effect.provide(IdGenerator.layer)
    )
    const result = await Effect.runPromise(program)
    return JSON.stringify(result)
  }
}

export class PayoutDO extends DurableObject<Env> {
  readonly #store = makePayoutStore(this.ctx.storage)

  /**
   * One command at a time per payout, for the same reason as a payment: the
   * idempotency read and the provider call that follows must not straddle a
   * duplicate command.
   */
  async execute(commandJson: string): Promise<string> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const command = Schema.decodeUnknownSync(PayoutDoCommandSchema)(JSON.parse(commandJson))
      const env = this.env
      const store = this.#store
      const vaultKey = Option.getOrElse(vaultKeyOf(env), () => "")
      const program = Effect.gen(function* () {
        const ids = yield* IdGenerator
        return yield* executePayout(
          {
            db: env.DB,
            store,
            routerStats: (merchantId) => env.ROUTER_STATS.get(env.ROUTER_STATS.idFromName(merchantId)),
            ids,
            vaultKey,
            connectorFor: (row) => connectorForRow(row, vaultKey),
            webhooksOut: env.WEBHOOKS_OUT
          },
          command
        )
      }).pipe(
        Effect.tapDefect((defect) =>
          Effect.logError(
            `payout do defect: ${String(defect)} ${defect instanceof Error ? (defect.stack ?? "") : ""}`
          )
        ),
        Effect.provide(IdGenerator.layer),
        Effect.provide(FetchHttpClient.layer)
      )
      const result = await Effect.runPromise(program)
      return JSON.stringify(result)
    })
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

type TokenRow = Record<string, SqlStorageValue> & {
  readonly token: string
  readonly merchant_id: string
  readonly ciphertext: string
  readonly iv: string
  readonly wrapped_dek: string
  readonly key_version: number
  readonly created_at: string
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

export class VaultDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(
      `CREATE TABLE IF NOT EXISTS tokens (
        token TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        iv TEXT NOT NULL,
        wrapped_dek TEXT NOT NULL,
        key_version INTEGER NOT NULL,
        created_at TEXT NOT NULL
      )`
    )
  }

  async tokenize(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(TokenizeCommand)(JSON.parse(requestJson))
    const result = await Effect.runPromise(this.#tokenize(command))
    return JSON.stringify(Schema.encodeSync(TokenizeResult)(result))
  }

  async detokenize(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(DetokenizeCommand)(JSON.parse(requestJson))
    const result = await Effect.runPromise(this.#detokenize(command))
    return JSON.stringify(Schema.encodeSync(DetokenizeResult)(result))
  }

  #tokenize(command: TokenizeCommand): Effect.Effect<TokenizeResult> {
    const env = this.env
    const sql = this.ctx.storage.sql
    return Effect.gen(function* () {
      const kek = yield* kekOf(env.VAULT_KEK).pipe(Effect.orDie)
      const rawDek = crypto.getRandomValues(new Uint8Array(32))
      const wrappedDek = yield* seal(kek, rawDek)
      const plaintext = new TextEncoder().encode(
        JSON.stringify(Schema.encodeSync(Card)(command.card))
      )
      const sealed = yield* seal(yield* envelopeKey(rawDek), plaintext)
      sql.exec(
        `INSERT INTO tokens (token, merchant_id, ciphertext, iv, wrapped_dek, key_version, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        command.token,
        command.merchantId,
        sealed.data,
        sealed.iv,
        encodeSealed(wrappedDek),
        vaultKeyVersion,
        command.createdAt
      )
      const result: TokenizeResult = { ok: true }
      return result
    })
  }

  #detokenize(command: DetokenizeCommand): Effect.Effect<DetokenizeResult> {
    const env = this.env
    const sql = this.ctx.storage.sql
    return Effect.gen(function* () {
      const row = sql
        .exec<TokenRow>(
          "SELECT token, merchant_id, ciphertext, iv, wrapped_dek, key_version, created_at FROM tokens WHERE token = ?",
          command.token
        )
        .toArray()
        .at(0)
      const refused: DetokenizeResult = {
        ok: false,
        error: "VaultTokenInvalid",
        token: command.token
      }
      if (row === undefined || row.merchant_id !== command.merchantId) {
        return refused
      }
      if (row.key_version !== vaultKeyVersion) {
        return refused
      }
      const card = yield* Effect.option(
        Effect.gen(function* () {
          const kek = yield* kekOf(env.VAULT_KEK).pipe(Effect.orDie)
          const rawDek = yield* open(kek, yield* decodeSealed(row.wrapped_dek))
          const plaintext = yield* open(yield* envelopeKey(rawDek), {
            v: 1,
            iv: row.iv,
            data: row.ciphertext
          })
          return yield* Schema.decodeUnknownEffect(Card)(
            JSON.parse(new TextDecoder().decode(plaintext))
          )
        })
      )
      if (Option.isNone(card)) {
        return refused
      }
      const result: DetokenizeResult = { ok: true, card: card.value }
      return result
    })
  }
}
