import { Effect, Option, Schema } from "effect"
import { fraudVelocityKeys } from "@zepay/core"
import { TokenId } from "@zepay/domain"
import type { FraudRules, PaymentIntent, ValidationFailed } from "@zepay/domain"
import { fraudRulesOf, saveFraudRules } from "../db/fraud.ts"
import { saveSellerVerdict } from "../db/verdicts.ts"
import type { SellerVerdict } from "../db/verdicts.ts"
import { nowIso } from "../time.ts"
import { cardFingerprintOf } from "../vault/client.ts"
import { fraudInputOf } from "./input.ts"

const decodeToken = Schema.decodeUnknownOption(TokenId)

const fingerprintOf = (env: Env, intent: PaymentIntent): Effect.Effect<string | undefined> => {
  const token = intent.paymentMethod?._tag === "card" ? decodeToken(intent.paymentMethod.token) : Option.none()
  return Option.match(token, {
    onNone: () => Effect.succeed(undefined),
    onSome: (known) => Effect.map(cardFingerprintOf(env, intent.merchantId, known), Option.getOrUndefined)
  })
}

export const recordSellerVerdict = (
  env: Env,
  intent: PaymentIntent,
  mode: "test" | "live",
  verdict: SellerVerdict | undefined
): Effect.Effect<void> =>
  Effect.gen(function* () {
    const target = { intent, mode, card: yield* fingerprintOf(env, intent), at: yield* nowIso }
    yield* saveSellerVerdict(env.DB, target, verdict)
  })

/** The seller's answer to a payment the fraud check held. Any other payment teaches nothing. */
export const recordReview = (
  env: Env,
  intent: PaymentIntent,
  mode: "test" | "live",
  verdict: "approved" | "refused"
): Effect.Effect<void> =>
  intent.fraud?.decision === "review" ? recordSellerVerdict(env, intent, mode, verdict) : Effect.void

/** The rules with this payment's card, phone and email blocked, or let in again. */
export const withShopper = (rules: FraudRules, intent: PaymentIntent, blocked: boolean): FraudRules => {
  const traces = new Map(
    fraudVelocityKeys(fraudInputOf(intent, undefined)).map(({ dimension, value }) => [dimension, value])
  )
  const listed = (
    list: ReadonlyArray<string>,
    trace: string | undefined,
    plain: (entry: string) => string = (entry) => entry.trim().toLowerCase()
  ): ReadonlyArray<string> => {
    if (trace === undefined) {
      return list
    }
    const others = list.filter((entry) => plain(entry) !== plain(trace))
    return blocked ? [...others, trace] : others
  }
  const phone = traces.get("phone")
  const { blocklist } = rules
  return {
    ...rules,
    blocklist: {
      ...blocklist,
      enabled: blocked || blocklist.enabled,
      cardTokens: listed(blocklist.cardTokens, traces.get("card_token")),
      emails: listed(blocklist.emails, traces.get("email")),
      phones: listed(blocklist.phones, phone === undefined ? undefined : `+${phone}`, (entry) => entry.replaceAll(/\D/gu, ""))
    }
  }
}

export const blockShopper = (
  db: D1Database,
  intent: PaymentIntent,
  blocked: boolean
): Effect.Effect<void, ValidationFailed> =>
  Effect.gen(function* () {
    const rules = yield* fraudRulesOf(db, intent.merchantId)
    yield* saveFraudRules(db, intent.merchantId, withShopper(rules, intent, blocked), yield* nowIso)
  })
