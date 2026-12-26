import { Schema } from "effect"
import { ApiKeyMode } from "@zepay/api-spec"
import { DomainError } from "@zepay/domain"
import type { DomainError as DomainErrorType } from "@zepay/domain"
import { BreakerState, RoutingObservation, RoutingStat } from "@zepay/core"
import type {
  BreakerState as BreakerStateType,
  RoutingObservation as RoutingObservationType,
  RoutingStat as RoutingStatType
} from "@zepay/core"

const codecError = Schema.toCodecJson(DomainError)

export const encodeError = (error: DomainErrorType): string =>
  JSON.stringify(Schema.encodeSync(codecError)(error))

export const decodeError = (json: string): DomainErrorType =>
  Schema.decodeUnknownSync(codecError)(JSON.parse(json))

const stamp = {
  idempotencyKey: Schema.String,
  requestHash: Schema.String,
  now: Schema.String
} as const

export const DoCommandSchema = Schema.Union([
  Schema.TaggedStruct("create", {
    paymentId: Schema.String,
    merchantId: Schema.String,
    request: Schema.String,
    keyMode: Schema.optionalKey(ApiKeyMode),
    ...stamp
  }),
  Schema.TaggedStruct("get", { paymentId: Schema.String }),
  Schema.TaggedStruct("attach", {
    paymentId: Schema.String,
    paymentMethod: Schema.String,
    ...stamp
  }),
  Schema.TaggedStruct("confirm", {
    paymentId: Schema.String,
    keyMode: Schema.optionalKey(ApiKeyMode),
    /** Where a provider sends the shopper back after its own page. */
    returnUrl: Schema.optionalKey(Schema.String),
    /** Where the shopper is, when they confirm from their own browser. */
    shopper: Schema.optionalKey(
      Schema.Struct({ address: Schema.optionalKey(Schema.String), country: Schema.optionalKey(Schema.String) })
    ),
    ...stamp
  }),
  Schema.TaggedStruct("capture", {
    paymentId: Schema.String,
    amount: Schema.optionalKey(Schema.String),
    ...stamp
  }),
  Schema.TaggedStruct("cancel", {
    paymentId: Schema.String,
    reason: Schema.optionalKey(Schema.String),
    ...stamp
  }),
  Schema.TaggedStruct("refund", {
    paymentId: Schema.String,
    refundId: Schema.String,
    amount: Schema.optionalKey(Schema.String),
    reason: Schema.optionalKey(Schema.String),
    ...stamp
  }),
  Schema.TaggedStruct("syncRefund", {
    paymentId: Schema.String,
    refundId: Schema.String,
    ...stamp
  }),
  Schema.TaggedStruct("retryRecovery", {
    paymentId: Schema.String,
    keyMode: Schema.optionalKey(ApiKeyMode),
    ...stamp
  })
])

export type DoCommand = typeof DoCommandSchema.Type

export type DoResult =
  | { readonly ok: true; readonly status: number; readonly body: string }
  | { readonly ok: false; readonly error: string }

export const DoResultSchema = Schema.Union([
  Schema.Struct({ ok: Schema.Literal(true), status: Schema.Int, body: Schema.String }),
  Schema.Struct({ ok: Schema.Literal(false), error: Schema.String })
])

export interface PaymentStub {
  execute(command: string): Promise<string>
}

export interface RouterStatsStub {
  snapshot(accountIdsJson: string): Promise<string>
  commit(patchJson: string): Promise<void>
  /** Adds to the record in one step, so payments that end together all count. */
  learn(observationsJson: string): Promise<void>
}

export interface StatsSnapshot {
  readonly stats: ReadonlyArray<RoutingStatType>
  readonly breakers: Readonly<Record<string, BreakerStateType>>
}

const SnapshotJson = Schema.Struct({
  stats: Schema.Array(RoutingStat),
  breakers: Schema.Record(Schema.String, BreakerState)
})

const codecSnapshot = Schema.toCodecJson(SnapshotJson)

export const encodeSnapshot = (snapshot: StatsSnapshot): string =>
  JSON.stringify(Schema.encodeSync(codecSnapshot)({ stats: [...snapshot.stats], breakers: snapshot.breakers }))

export const decodeSnapshot = (json: string): StatsSnapshot =>
  Schema.decodeUnknownSync(codecSnapshot)(JSON.parse(json))

export type StatsPatch = StatsSnapshot

export const encodePatch = encodeSnapshot

export const decodePatch = decodeSnapshot

const codecObservations = Schema.toCodecJson(Schema.Array(RoutingObservation))

export const encodeObservations = (observations: ReadonlyArray<RoutingObservationType>): string =>
  JSON.stringify(Schema.encodeSync(codecObservations)([...observations]))

export const decodeObservations = (json: string): ReadonlyArray<RoutingObservationType> =>
  Schema.decodeUnknownSync(codecObservations)(JSON.parse(json))

const codecAccountIds = Schema.toCodecJson(Schema.Array(Schema.String))

export const decodeAccountIds = (json: string): ReadonlyArray<string> =>
  Schema.decodeUnknownSync(codecAccountIds)(JSON.parse(json))

export const encodeAccountIds = (accountIds: ReadonlyArray<string>): string =>
  JSON.stringify(Schema.encodeSync(codecAccountIds)([...accountIds]))
