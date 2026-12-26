import { DurableObject } from "cloudflare:workers"
import { Effect, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { IdGenerator, MerchantId, NetworkToken, TokenId } from "@zepay/domain"
import type { ConnectorError, NetworkToken as NetworkTokenType } from "@zepay/domain"
import { makeSimulatorTokenizationProvider } from "@zepay/connectors"
import {
  BreakerState,
  RoutingKey,
  banditSettings,
  observeAnswer,
  observeOutcome,
  priorStats,
  routingKeyId
} from "@zepay/core"
import type { BreakerState as BreakerStateType, RoutingStat } from "@zepay/core"
import { execute } from "./payments/engine.ts"
import { makeStore } from "./payments/store.ts"
import { executePayout } from "./payouts/engine.ts"
import { makePayoutStore, PayoutDoCommandSchema } from "./payouts/store.ts"
import { DoCommandSchema, decodeAccountIds, decodeObservations, decodePatch, encodeSnapshot } from './payments/protocol.ts';
import type { DoCommand } from './payments/protocol.ts';
import { vaultKeyOf } from "./sealing.ts"
import { connectorForRow } from "./connectors/cache.ts"
import { fraudProviderOf } from "./fraud/registry.ts"
import { Card } from "./vault/card.ts"
import { cardFingerprintOf, cryptogramOf, networkTokenOf, provisionNetworkTokenOf } from "./vault/client.ts"
import { decodeSealed, encodeSealed, envelopeKey, open, seal } from "./vault/envelope.ts"
import { cardFingerprintOf as fingerprintOf, kekOf, vaultKeyVersion } from "./vault/keys.ts"
import {
  CardFingerprintResult,
  DetokenizeCommand,
  DetokenizeResult,
  NetworkTokenCommand,
  NetworkTokenCryptogramCommand,
  NetworkTokenCryptogramResult,
  NetworkTokenRefreshCommand,
  NetworkTokenRefreshResult,
  NetworkTokenResult,
  NetworkTokenStatusCommand,
  ProvisionResult,
  TokenizeCommand,
  TokenizeResult
} from "./vault/protocol.ts"
import { reportCause } from "./telemetry/errors.ts"
import { reporterOf } from "./telemetry/send.ts"
import { applyPspEvent } from "./webhooks/apply.ts"
import { decodePspEventJson } from "./webhooks/messages.ts"
import { settleSubscriptionPayment } from "./subscriptions/service.ts"
import { now, nowIso } from "./time.ts"

const codecKey = Schema.toCodecJson(RoutingKey)
const codecBreaker = Schema.toCodecJson(BreakerState)
const decodeMerchantId = Schema.decodeUnknownSync(MerchantId)
const decodeTokenId = Schema.decodeUnknownSync(TokenId)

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
      if (command._tag === "create" && command.keyMode !== undefined) {
        store.rememberKeyMode(command.keyMode)
      }
      const report = reporterOf(env)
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
            networkTokenFor: (merchantId, token) =>
              networkTokenOf(env, decodeMerchantId(merchantId), decodeTokenId(token)),
            networkTokenCryptogram: (merchantId, token, amount) =>
              cryptogramOf(env, decodeMerchantId(merchantId), decodeTokenId(token), amount),
            provisionNetworkToken: (merchantId, token) =>
              provisionNetworkTokenOf(env, decodeMerchantId(merchantId), decodeTokenId(token)),
            cardFingerprint: (merchantId, token) =>
              cardFingerprintOf(env, decodeMerchantId(merchantId), decodeTokenId(token)),
            fraudProviderOf,
            webhooksOut: env.WEBHOOKS_OUT,
            report
          },
          command
        )
      }).pipe(
        Effect.tapCause((cause) => Effect.sync(() => reportCause(report, "payment", cause))),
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
   * Outside `blockConcurrencyWhile`: claiming is one synchronous step, and the
   * mail that follows must not hold up a command on this payment.
   */
  claimReceipt(): ReturnType<ReturnType<typeof makeStore>["claimReceipt"]> {
    return this.#store.claimReceipt()
  }

  releaseReceipt(): void {
    this.#store.releaseReceipt()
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
    const report = reporterOf(env)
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
            networkTokenFor: (merchantId, token) =>
              networkTokenOf(env, decodeMerchantId(merchantId), decodeTokenId(token)),
            networkTokenCryptogram: (merchantId, token, amount) =>
              cryptogramOf(env, decodeMerchantId(merchantId), decodeTokenId(token), amount),
            provisionNetworkToken: (merchantId, token) =>
              provisionNetworkTokenOf(env, decodeMerchantId(merchantId), decodeTokenId(token)),
            cardFingerprint: (merchantId, token) =>
              cardFingerprintOf(env, decodeMerchantId(merchantId), decodeTokenId(token)),
            fraudProviderOf,
            metrics: env.METRICS,
            webhooksOut: env.WEBHOOKS_OUT,
            report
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
      Effect.tapCause((cause) => Effect.sync(() => reportCause(report, "payment", cause))),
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
        Effect.tapCause((cause) => Effect.sync(() => reportCause(reporterOf(env), "payout", cause))),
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
  readonly answer_ms: number | null
}

const statOf = (row: StatsRow): RoutingStat => ({
  key: Schema.decodeUnknownSync(codecKey)(JSON.parse(row.key_json)),
  stats: { alpha: row.alpha, beta: row.beta },
  ...(row.answer_ms === null ? undefined : { answerMs: row.answer_ms })
})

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
  readonly network_token_sealed: string | null
}

type TokenColumn = Record<string, SqlStorageValue> & {
  readonly name: string
}

interface OpenedToken {
  readonly card: Card
  readonly key: CryptoKey
}

const tokenization = makeSimulatorTokenizationProvider()

const refusedProvision = (token: string): ProvisionResult => ({
  ok: false,
  error: "VaultTokenInvalid",
  token
})

type NetworkRefusal = Extract<NetworkTokenResult, { readonly ok: false }>["error"]

interface NetworkRefusalResult {
  readonly ok: false
  readonly error: NetworkRefusal
  readonly token: string
}

const refusedNetwork = (error: NetworkRefusal, token: string): NetworkRefusalResult => ({
  ok: false,
  error,
  token
})

export class RouterStatsDO extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS stats (key_id TEXT PRIMARY KEY, key_json TEXT NOT NULL, alpha REAL NOT NULL, beta REAL NOT NULL)"
    )
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS breakers (account_id TEXT PRIMARY KEY, state_json TEXT NOT NULL)"
    )
    const columns = ctx.storage.sql.exec<TokenColumn>("PRAGMA table_info(stats)").toArray()
    if (!columns.some((column) => column.name === "answer_ms")) {
      ctx.storage.sql.exec("ALTER TABLE stats ADD COLUMN answer_ms REAL")
    }
  }

  snapshot(accountIdsJson: string): Promise<string> {
    return Promise.resolve(this.#snapshot(accountIdsJson))
  }

  commit(patchJson: string): Promise<void> {
    this.#commit(patchJson)
    return Promise.resolve()
  }

  learn(observationsJson: string): Promise<void> {
    for (const { key, outcome, answerMs } of decodeObservations(observationsJson)) {
      const row = this.ctx.storage.sql
        .exec<StatsRow>("SELECT * FROM stats WHERE key_id = ?", routingKeyId(key))
        .toArray()
        .at(0)
      const before = row === undefined ? { key, stats: priorStats(banditSettings) } : statOf(row)
      const counted = outcome === undefined ? before : observeOutcome(before, outcome, banditSettings)
      this.#save(answerMs === undefined ? counted : observeAnswer(counted, answerMs))
    }
    return Promise.resolve()
  }

  #snapshot(accountIdsJson: string): string {
    const sql = this.ctx.storage.sql
    const wanted = decodeAccountIds(accountIdsJson)
    const rows = sql.exec<StatsRow>("SELECT * FROM stats").toArray()
    const stats = rows
      .filter((row) => wanted.some((accountId) => row.key_id.startsWith(`${accountId}|`)))
      .map(statOf)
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

  #save(stat: RoutingStat): void {
    this.ctx.storage.sql.exec(
      `INSERT INTO stats (key_id, key_json, alpha, beta, answer_ms) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (key_id) DO UPDATE SET alpha = excluded.alpha, beta = excluded.beta, answer_ms = excluded.answer_ms`,
      routingKeyId(stat.key),
      JSON.stringify(Schema.encodeSync(codecKey)(stat.key)),
      stat.stats.alpha,
      stat.stats.beta,
      stat.answerMs ?? null
    )
  }

  #commit(patchJson: string): void {
    const sql = this.ctx.storage.sql
    const patch = decodePatch(patchJson)
    for (const stat of patch.stats) {
      this.#save(stat)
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
  readonly #pending = new Map<string, Promise<void>>()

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
        created_at TEXT NOT NULL,
        network_token_sealed TEXT
      )`
    )
    const columns = ctx.storage.sql.exec<TokenColumn>("PRAGMA table_info(tokens)").toArray()
    if (!columns.some((column) => column.name === "network_token_sealed")) {
      ctx.storage.sql.exec("ALTER TABLE tokens ADD COLUMN network_token_sealed TEXT")
    }
  }

  async tokenize(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(TokenizeCommand)(JSON.parse(requestJson))
    const result = await Effect.runPromise(this.#tokenize(command))
    if (command.saveForOffSession === true) {
      this.#scheduleProvisioning(command)
    }
    return JSON.stringify(Schema.encodeSync(TokenizeResult)(result))
  }

  async detokenize(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(DetokenizeCommand)(JSON.parse(requestJson))
    const result = await Effect.runPromise(this.#detokenize(command))
    return JSON.stringify(Schema.encodeSync(DetokenizeResult)(result))
  }

  async cardFingerprint(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(DetokenizeCommand)(JSON.parse(requestJson))
    const env = this.env
    const result = await Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const opened = yield* this.#detokenize(command)
        const answer: CardFingerprintResult = opened.ok
          ? {
              ok: true,
              fingerprint: yield* fingerprintOf(env.VAULT_KEK, command.merchantId, opened.card.number)
            }
          : opened
        return answer
      }).pipe(Effect.orDie)
    )
    return JSON.stringify(Schema.encodeSync(CardFingerprintResult)(result))
  }

  async provisionNetworkToken(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(NetworkTokenCommand)(JSON.parse(requestJson))
    await this.#pending.get(command.token)
    const result = await Effect.runPromise(this.#provision(command))
    return JSON.stringify(Schema.encodeSync(ProvisionResult)(result))
  }

  async networkToken(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(NetworkTokenCommand)(JSON.parse(requestJson))
    await this.#pending.get(command.token)
    const result = await Effect.runPromise(this.#networkTokenOf(command))
    return JSON.stringify(Schema.encodeSync(NetworkTokenResult)(result))
  }

  async networkTokenCryptogram(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(NetworkTokenCryptogramCommand)(JSON.parse(requestJson))
    await this.#pending.get(command.token)
    const result = await Effect.runPromise(this.#cryptogramOf(command))
    return JSON.stringify(Schema.encodeSync(NetworkTokenCryptogramResult)(result))
  }

  async refreshNetworkToken(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(NetworkTokenRefreshCommand)(JSON.parse(requestJson))
    await this.#pending.get(command.token)
    const result = await Effect.runPromise(this.#refreshNetworkToken(command))
    return JSON.stringify(Schema.encodeSync(NetworkTokenRefreshResult)(result))
  }

  async setNetworkTokenStatus(requestJson: string): Promise<string> {
    const command = Schema.decodeUnknownSync(NetworkTokenStatusCommand)(JSON.parse(requestJson))
    await this.#pending.get(command.token)
    const result = await Effect.runPromise(this.#setNetworkTokenStatus(command))
    return JSON.stringify(Schema.encodeSync(NetworkTokenRefreshResult)(result))
  }

  #scheduleProvisioning(command: TokenizeCommand): void {
    const run = Effect.runPromise(this.#provision(command)).then(
      () => undefined,
      () => undefined
    )
    this.#pending.set(command.token, run)
    this.ctx.waitUntil(run.finally(() => {
      this.#pending.delete(command.token)
    }))
  }

  #row(merchantId: string, token: string): TokenRow | undefined {
    const row = this.ctx.storage.sql
      .exec<TokenRow>("SELECT * FROM tokens WHERE token = ?", token)
      .toArray()
      .at(0)
    return row === undefined || row.merchant_id !== merchantId ? undefined : row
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
    const vault = this
    const refused: DetokenizeResult = {
      ok: false,
      error: "VaultTokenInvalid",
      token: command.token
    }
    return Effect.gen(function* () {
      const row = vault.#row(command.merchantId, command.token)
      if (row === undefined || row.key_version !== vaultKeyVersion) {
        return refused
      }
      const opened = yield* vault.#openRecord(row)
      if (Option.isNone(opened)) {
        return refused
      }
      const result: DetokenizeResult = { ok: true, card: opened.value.card }
      return result
    })
  }

  #openRecord(row: TokenRow): Effect.Effect<Option.Option<OpenedToken>> {
    const env = this.env
    return Effect.gen(function* () {
      const kek = yield* kekOf(env.VAULT_KEK).pipe(Effect.orDie)
      const rawDek = yield* open(kek, yield* decodeSealed(row.wrapped_dek))
      const key = yield* envelopeKey(rawDek)
      const plaintext = yield* open(key, {
        v: 1,
        iv: row.iv,
        data: row.ciphertext
      })
      const card = yield* Schema.decodeUnknownEffect(Card)(
        JSON.parse(new TextDecoder().decode(plaintext))
      )
      return Option.some({ card, key })
    }).pipe(Effect.catch(() => Effect.succeed(Option.none())))
  }

  #readNetworkToken(
    row: TokenRow,
    key: CryptoKey
  ): Effect.Effect<Option.Option<NetworkTokenType>> {
    if (row.network_token_sealed === null) {
      return Effect.succeed(Option.none())
    }
    const sealedJson = row.network_token_sealed
    return Effect.gen(function* () {
      const sealed = yield* decodeSealed(sealedJson)
      const plaintext = yield* open(key, sealed)
      return yield* Schema.decodeUnknownEffect(NetworkToken)(
        JSON.parse(new TextDecoder().decode(plaintext))
      )
    }).pipe(
      Effect.map(Option.some),
      Effect.catch(() => Effect.succeed(Option.none()))
    )
  }

  #writeNetworkToken(
    token: string,
    key: CryptoKey,
    record: NetworkTokenType
  ): Effect.Effect<void> {
    const sql = this.ctx.storage.sql
    return Effect.gen(function* () {
      const plaintext = new TextEncoder().encode(
        JSON.stringify(Schema.encodeSync(NetworkToken)(record))
      )
      const sealed = yield* seal(key, plaintext)
      sql.exec(
        "UPDATE tokens SET network_token_sealed = ? WHERE token = ?",
        encodeSealed(sealed),
        token
      )
    })
  }

  #provision(command: NetworkTokenCommand): Effect.Effect<ProvisionResult> {
    const vault = this
    return Effect.gen(function* () {
      const row = vault.#row(command.merchantId, command.token)
      if (row === undefined || row.key_version !== vaultKeyVersion) {
        return refusedProvision(command.token)
      }
      const opened = yield* vault.#openRecord(row)
      if (Option.isNone(opened)) {
        return refusedProvision(command.token)
      }
      const existing = yield* vault.#readNetworkToken(row, opened.value.key)
      const at = yield* now
      const record = Option.isSome(existing)
        ? yield* vault.#refreshRecord(existing.value, opened.value.card, at)
        : yield* vault.#newRecord(opened.value.card, at)
      yield* vault.#writeNetworkToken(command.token, opened.value.key, record)
      const result: ProvisionResult = { ok: true }
      return result
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`network token provisioning failed: ${String(error)}`).pipe(
          Effect.as(refusedProvision(command.token))
        )
      )
    )
  }

  #newRecord(card: Card, at: NetworkTokenType["updatedAt"]): Effect.Effect<NetworkTokenType, ConnectorError> {
    return Effect.map(
      tokenization.provision({
        number: card.number,
        expMonth: card.expMonth,
        expYear: card.expYear,
        last4: card.last4
      }),
      (provisioned) => ({ ...provisioned, status: "active" as const, updatedAt: at })
    )
  }

  #refreshRecord(
    existing: NetworkTokenType,
    card: Card,
    at: NetworkTokenType["updatedAt"]
  ): Effect.Effect<NetworkTokenType, ConnectorError> {
    return Effect.map(
      tokenization.refresh(existing.tokenRef, {
        number: card.number,
        expMonth: card.expMonth,
        expYear: card.expYear,
        last4: card.last4
      }),
      (refreshed) => ({
        ...existing,
        last4: refreshed.last4,
        expiry: refreshed.expiry,
        updatedAt: at
      })
    )
  }

  #networkTokenOf(command: NetworkTokenCommand): Effect.Effect<NetworkTokenResult> {
    const vault = this
    return Effect.gen(function* () {
      const row = vault.#row(command.merchantId, command.token)
      if (row === undefined || row.key_version !== vaultKeyVersion) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const opened = yield* vault.#openRecord(row)
      if (Option.isNone(opened)) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const record = yield* vault.#readNetworkToken(row, opened.value.key)
      if (Option.isNone(record)) {
        return refusedNetwork("NetworkTokenMissing", command.token)
      }
      const result: NetworkTokenResult = { ok: true, networkToken: record.value }
      return result
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`network token read failed: ${String(error)}`).pipe(
          Effect.as(refusedNetwork("TokenizationFailed", command.token))
        )
      )
    )
  }

  #cryptogramOf(
    command: NetworkTokenCryptogramCommand
  ): Effect.Effect<NetworkTokenCryptogramResult> {
    const vault = this
    return Effect.gen(function* () {
      const row = vault.#row(command.merchantId, command.token)
      if (row === undefined || row.key_version !== vaultKeyVersion) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const opened = yield* vault.#openRecord(row)
      if (Option.isNone(opened)) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const record = yield* vault.#readNetworkToken(row, opened.value.key)
      if (Option.isNone(record)) {
        return refusedNetwork("NetworkTokenMissing", command.token)
      }
      if (record.value.status !== "active") {
        return refusedNetwork("NetworkTokenInactive", command.token)
      }
      const cryptogram = yield* tokenization.cryptogram(record.value.tokenRef, command.amount)
      const result: NetworkTokenCryptogramResult = {
        ok: true,
        cryptogram: cryptogram.cryptogram,
        eci: cryptogram.eci
      }
      return result
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`network token cryptogram failed: ${String(error)}`).pipe(
          Effect.as(refusedNetwork("TokenizationFailed", command.token))
        )
      )
    )
  }

  #refreshNetworkToken(
    command: NetworkTokenRefreshCommand
  ): Effect.Effect<NetworkTokenRefreshResult> {
    const vault = this
    return Effect.gen(function* () {
      const row = vault.#row(command.merchantId, command.token)
      if (row === undefined || row.key_version !== vaultKeyVersion) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const opened = yield* vault.#openRecord(row)
      if (Option.isNone(opened)) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const record = yield* vault.#readNetworkToken(row, opened.value.key)
      if (Option.isNone(record)) {
        return refusedNetwork("NetworkTokenMissing", command.token)
      }
      const refreshed = yield* vault.#refreshRecord(record.value, command.card, yield* now)
      yield* vault.#writeNetworkToken(command.token, opened.value.key, refreshed)
      const result: NetworkTokenRefreshResult = { ok: true }
      return result
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`network token refresh failed: ${String(error)}`).pipe(
          Effect.as(refusedNetwork("TokenizationFailed", command.token))
        )
      )
    )
  }

  #setNetworkTokenStatus(
    command: NetworkTokenStatusCommand
  ): Effect.Effect<NetworkTokenRefreshResult> {
    const vault = this
    return Effect.gen(function* () {
      const row = vault.#row(command.merchantId, command.token)
      if (row === undefined || row.key_version !== vaultKeyVersion) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const opened = yield* vault.#openRecord(row)
      if (Option.isNone(opened)) {
        return refusedNetwork("VaultTokenInvalid", command.token)
      }
      const record = yield* vault.#readNetworkToken(row, opened.value.key)
      if (Option.isNone(record)) {
        return refusedNetwork("NetworkTokenMissing", command.token)
      }
      const next: NetworkTokenType = {
        ...record.value,
        status: command.status,
        updatedAt: yield* now
      }
      yield* vault.#writeNetworkToken(command.token, opened.value.key, next)
      const result: NetworkTokenRefreshResult = { ok: true }
      return result
    }).pipe(
      Effect.catch((error) =>
        Effect.logWarning(`network token status update failed: ${String(error)}`).pipe(
          Effect.as(refusedNetwork("TokenizationFailed", command.token))
        )
      )
    )
  }
}
