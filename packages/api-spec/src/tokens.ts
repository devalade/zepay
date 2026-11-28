import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { TokenId } from "@zepay/domain"
import { PublishableKeyAuth } from "./auth.ts"
import { InternalError, RateLimitedError, UnauthorizedError, ValidationFailedError, VaultTokenInvalidError } from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const CardDetails = Schema.Struct({
  number: Schema.String,
  expMonth: Schema.Int,
  expYear: Schema.Int,
  cvc: Schema.String,
  holderName: Schema.optionalKey(Schema.String)
})

export type CardDetails = typeof CardDetails.Type

export const TokenCreateRequest = Schema.Struct({
  card: CardDetails
})

export type TokenCreateRequest = typeof TokenCreateRequest.Type

export const TokenCreateResponse = Schema.Struct({
  id: TokenId
})

export type TokenCreateResponse = typeof TokenCreateResponse.Type

export const TokensGroup = HttpApiGroup.make("tokens")
  .add(
    HttpApiEndpoint.post("create", "/tokens", {
      headers: IdempotentHeaders,
      payload: TokenCreateRequest.pipe(HttpApiSchema.asJson()),
      success: TokenCreateResponse.pipe(HttpApiSchema.status(201)),
      error: [ValidationFailedError, VaultTokenInvalidError, UnauthorizedError, RateLimitedError, InternalError]
    })
  )
  .prefix("/v1")
  .middleware(PublishableKeyAuth)
