import { Effect, Schema } from "effect"
import type { DomainError, MerchantId, TokenId } from "@zepay/domain"
import { VaultTokenInvalid } from "@zepay/domain"
import type { Card } from "./card.ts"
import {
  DetokenizeCommand,
  DetokenizeResult,
  TokenizeCommand,
  TokenizeResult
} from "./protocol.ts"
import type { VaultStub } from "./protocol.ts"

/**
 * One Durable Object per merchant. The namespace scopes every token to the
 * merchant that minted it, so a token from another merchant resolves to an
 * instance that has never seen it.
 */
const stubOf = (env: Env, merchantId: MerchantId): VaultStub =>
  env.VAULT.get(env.VAULT.idFromName(merchantId))

const call = (env: Env, merchantId: MerchantId, invoke: (stub: VaultStub) => Promise<string>) =>
  Effect.tryPromise({
    try: () => invoke(stubOf(env, merchantId)),
    catch: (cause) =>
      new Error(`VaultDO call failed: ${cause instanceof Error ? cause.message : String(cause)}`)
  }).pipe(Effect.orDie)

export const tokenizeCard = Effect.fn("vault.tokenizeCard")(function* (
  env: Env,
  command: TokenizeCommand
): Effect.fn.Return<void, DomainError> {
  const response = yield* call(env, command.merchantId, (stub) =>
    stub.tokenize(JSON.stringify(Schema.encodeSync(TokenizeCommand)(command)))
  )
  const result = yield* Schema.decodeUnknownEffect(TokenizeResult)(JSON.parse(response)).pipe(
    Effect.orDie
  )
  if (!result.ok) {
    return yield* Effect.fail(new VaultTokenInvalid({ token: result.token }))
  }
})

export const detokenizeCard = Effect.fn("vault.detokenizeCard")(function* (
  env: Env,
  merchantId: MerchantId,
  token: TokenId
): Effect.fn.Return<Card, DomainError> {
  const command = Schema.encodeSync(DetokenizeCommand)({ merchantId, token })
  const response = yield* call(env, merchantId, (stub) =>
    stub.detokenize(JSON.stringify(command))
  )
  const result = yield* Schema.decodeUnknownEffect(DetokenizeResult)(JSON.parse(response)).pipe(
    Effect.orDie
  )
  if (!result.ok) {
    return yield* Effect.fail(new VaultTokenInvalid({ token: result.token }))
  }
  return result.card
})
