import { Schema } from "effect"

export const IdempotencyKey = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.brand("IdempotencyKey")
)

export type IdempotencyKey = typeof IdempotencyKey.Type

export const IdempotentHeaders = Schema.Struct({
  "Idempotency-Key": IdempotencyKey
})

export const cursorFields = {
  limit: Schema.optionalKey(Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 100 })))),
  cursor: Schema.optionalKey(Schema.String)
}

export const cursorQuery = Schema.Struct(cursorFields)

export type CursorQuery = typeof cursorQuery.Type

export const pageOf = <S extends Schema.Constraint>(item: S) =>
  Schema.Struct({
    data: Schema.Array(item),
    hasMore: Schema.Boolean,
    nextCursor: Schema.optionalKey(Schema.String)
  })

export const connectorNames = [
  "simulator",
  "stripe",
  "adyen",
  "checkout",
  "paystack",
  "flutterwave",
  "pawapay",
  "fedapay",
  "feexpay",
  "payplus",
  "kkiapay"
] as const

export const ConnectorName = Schema.Literals(connectorNames)

export type ConnectorName = typeof ConnectorName.Type

export const ApiKeyMode = Schema.Literals(["test", "live"])

export type ApiKeyMode = typeof ApiKeyMode.Type

export const ApiKeyStatus = Schema.Literals(["active", "revoked"])

export type ApiKeyStatus = typeof ApiKeyStatus.Type
