import { Effect, Option, Schema } from "effect"
import type { DomainError, MerchantId, NetworkToken, NetworkTokenStatus, TokenId } from "@zepay/domain"
import { VaultTokenInvalid } from "@zepay/domain"
import type { Card } from "./card.ts"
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

/** None when the vault cannot tell: a card nobody can recognize is still allowed to pay. */
export const cardFingerprintOf = (
  env: Env,
  merchantId: MerchantId,
  token: TokenId
): Effect.Effect<Option.Option<string>> =>
  Effect.gen(function* () {
    const command = Schema.encodeSync(DetokenizeCommand)({ merchantId, token })
    const response = yield* call(env, merchantId, (stub) =>
      stub.cardFingerprint(JSON.stringify(command))
    )
    const result = yield* Schema.decodeUnknownEffect(CardFingerprintResult)(JSON.parse(response)).pipe(
      Effect.orDie
    )
    return result.ok ? Option.some(result.fingerprint) : Option.none()
  }).pipe(
    Effect.catchCause(() =>
      Effect.as(Effect.logWarning(`the vault did not recognize the card of ${token}`), Option.none())
    )
  )

export const networkTokenOf = (
  env: Env,
  merchantId: MerchantId,
  token: TokenId
): Effect.Effect<Option.Option<NetworkToken>> =>
  Effect.gen(function* () {
    const command = Schema.encodeSync(NetworkTokenCommand)({ merchantId, token })
    const response = yield* call(env, merchantId, (stub) =>
      stub.networkToken(JSON.stringify(command))
    )
    const result = yield* Schema.decodeUnknownEffect(NetworkTokenResult)(JSON.parse(response)).pipe(
      Effect.orDie
    )
    return result.ok ? Option.some(result.networkToken) : Option.none()
  }).pipe(Effect.catchCause(() => Effect.succeed(Option.none())))

export const cryptogramOf = (
  env: Env,
  merchantId: MerchantId,
  token: TokenId,
  amount: NetworkTokenCryptogramCommand["amount"]
): Effect.Effect<Option.Option<{ readonly cryptogram: string; readonly eci: string }>> =>
  Effect.gen(function* () {
    const command = Schema.encodeSync(NetworkTokenCryptogramCommand)({ merchantId, token, amount })
    const response = yield* call(env, merchantId, (stub) =>
      stub.networkTokenCryptogram(JSON.stringify(command))
    )
    const result = yield* Schema.decodeUnknownEffect(NetworkTokenCryptogramResult)(
      JSON.parse(response)
    ).pipe(Effect.orDie)
    return result.ok ? Option.some({ cryptogram: result.cryptogram, eci: result.eci }) : Option.none()
  }).pipe(Effect.catchCause(() => Effect.succeed(Option.none())))

export const provisionNetworkTokenOf = (
  env: Env,
  merchantId: MerchantId,
  token: TokenId
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const command = Schema.encodeSync(NetworkTokenCommand)({ merchantId, token })
    const response = yield* call(env, merchantId, (stub) =>
      stub.provisionNetworkToken(JSON.stringify(command))
    )
    const result = yield* Schema.decodeUnknownEffect(ProvisionResult)(JSON.parse(response)).pipe(
      Effect.orDie
    )
    if (!result.ok) {
      yield* Effect.logWarning(`network token was not provisioned for ${token}`)
    }
  }).pipe(Effect.ignoreCause)

export const refreshNetworkTokenOf = (
  env: Env,
  merchantId: MerchantId,
  token: TokenId,
  card: Card
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const command = Schema.encodeSync(NetworkTokenRefreshCommand)({ merchantId, token, card })
    const response = yield* call(env, merchantId, (stub) =>
      stub.refreshNetworkToken(JSON.stringify(command))
    )
    const result = yield* Schema.decodeUnknownEffect(NetworkTokenRefreshResult)(
      JSON.parse(response)
    ).pipe(Effect.orDie)
    if (!result.ok) {
      yield* Effect.logWarning(`network token was not refreshed for ${token}`)
    }
  }).pipe(Effect.ignoreCause)

export const setNetworkTokenStatusOf = (
  env: Env,
  merchantId: MerchantId,
  token: TokenId,
  status: NetworkTokenStatus
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const command = Schema.encodeSync(NetworkTokenStatusCommand)({ merchantId, token, status })
    const response = yield* call(env, merchantId, (stub) =>
      stub.setNetworkTokenStatus(JSON.stringify(command))
    )
    const result = yield* Schema.decodeUnknownEffect(NetworkTokenRefreshResult)(
      JSON.parse(response)
    ).pipe(Effect.orDie)
    if (!result.ok) {
      yield* Effect.logWarning(`network token status was not changed for ${token}`)
    }
  }).pipe(Effect.ignoreCause)


