import { Schema } from "effect"

const Identifier = Schema.Union([Schema.Number, Schema.String])

const Currency = Schema.Union([Schema.String, Schema.Struct({ iso: Schema.String })])

export const FedapayTransaction = Schema.Struct({
  id: Identifier,
  reference: Schema.optionalKey(Schema.NullOr(Schema.String)),
  merchant_reference: Schema.optionalKey(Schema.NullOr(Schema.String)),
  amount: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  fees: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  currency: Schema.optionalKey(Schema.NullOr(Currency)),
  status: Schema.String,
  last_error: Schema.optionalKey(Schema.NullOr(Schema.Unknown)),
  last_error_code: Schema.optionalKey(Schema.NullOr(Schema.String)),
  created_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
  updated_at: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type FedapayTransaction = typeof FedapayTransaction.Type

/** FedaPay answers a bare transaction object in most cases and a `v1/transaction` wrapper in others. */
export const FedapayTransactionAnswer = Schema.Union([
  Schema.Struct({ "v1/transaction": FedapayTransaction }),
  FedapayTransaction
])

export type FedapayTransactionAnswer = typeof FedapayTransactionAnswer.Type

export const transactionOf = (answer: FedapayTransactionAnswer): FedapayTransaction =>
  "v1/transaction" in answer ? answer["v1/transaction"] : answer

export const FedapayToken = Schema.Struct({
  token: Schema.String,
  url: Schema.String
})

export type FedapayToken = typeof FedapayToken.Type

export const FedapayWebhookBody = Schema.Struct({
  name: Schema.String,
  id: Schema.optionalKey(Identifier),
  transaction_id: Schema.optionalKey(Identifier),
  entity: Schema.optionalKey(
    Schema.Struct({
      id: Schema.optionalKey(Identifier),
      created_at: Schema.optionalKey(Schema.NullOr(Schema.String))
    })
  ),
  data: Schema.optionalKey(
    Schema.Struct({
      id: Schema.optionalKey(Identifier),
      created_at: Schema.optionalKey(Schema.NullOr(Schema.String))
    })
  ),
  created_at: Schema.optionalKey(Schema.NullOr(Schema.String))
})

export type FedapayWebhookBody = typeof FedapayWebhookBody.Type

export const currencyIsoOf = (currency: FedapayTransaction["currency"]): string | undefined => {
  if (currency === null || currency === undefined) {
    return undefined
  }
  return typeof currency === "string" ? currency : currency.iso
}

export const lastErrorTextOf = (transaction: FedapayTransaction): string => {
  const value: unknown = transaction.last_error
  if (typeof value === "string") {
    return value
  }
  if (typeof value === "object" && value !== null) {
    if ("message" in value && typeof value.message === "string") {
      return value.message
    }
    if ("code" in value && typeof value.code === "string") {
      return value.code
    }
  }
  return transaction.last_error_code ?? ""
}
