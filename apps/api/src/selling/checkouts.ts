import { Effect, Option, Schema } from "effect"
import { EmailAddress } from "@zepay/api-spec"
import type { CheckoutCreateRequest } from "@zepay/api-spec"
import { CheckoutLinkInvalid, ValidationFailed } from "@zepay/domain"
import { findCheckout } from "../db/checkouts.ts"
import type { CheckoutRow } from "../db/checkouts.ts"
import { nowIso } from "../time.ts"

const lifetimeMs = 24 * 60 * 60 * 1000
const maxUserIdLength = 200
const maxReturnUrlLength = 2000

const decodeEmail = Schema.decodeUnknownOption(EmailAddress)

export const checkoutExpiresAt = (createdAt: string): string =>
  new Date(Date.parse(createdAt) + lifetimeMs).toISOString()

export const invalidField = (path: ReadonlyArray<string>, message: string): ValidationFailed =>
  new ValidationFailed({ issues: [{ path: [...path], message }] })

const isReturnUrl = (value: string): boolean => {
  if (value.length > maxReturnUrlLength || !URL.canParse(value)) {
    return false
  }
  const url = new URL(value)
  return (
    url.protocol === "https:" ||
    (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1"))
  )
}

/** Who the checkout is for and where they go back to, checked and trimmed. */
export const checkoutShopperOf = (request: CheckoutCreateRequest) =>
  Effect.gen(function* () {
    const userId = request.user.id.trim()
    if (userId === "" || userId.length > maxUserIdLength) {
      return yield* Effect.fail(
        invalidField(["user", "id"], "must be 1 to 200 characters; send your own ID for this user")
      )
    }
    const email = request.user.email?.trim()
    if (email !== undefined && Option.isNone(decodeEmail(email))) {
      return yield* Effect.fail(invalidField(["user", "email"], "is not an email address; fix it or leave it out"))
    }
    const returnUrl = request.returnUrl?.trim()
    if (returnUrl !== undefined && !isReturnUrl(returnUrl)) {
      return yield* Effect.fail(
        invalidField(["returnUrl"], "must be an https address, or http on localhost or 127.0.0.1")
      )
    }
    return { userId, email: email ?? null, returnUrl: returnUrl ?? null }
  })

/** The checkout a payment page names, only for its own product and only for a day. */
export const openCheckout = (
  db: D1Database,
  id: string,
  productId: string
): Effect.Effect<CheckoutRow, CheckoutLinkInvalid> =>
  Effect.gen(function* () {
    const row = yield* findCheckout(db, id)
    const at = yield* nowIso
    if (row === undefined || row.product_id !== productId || Date.parse(row.expires_at) <= Date.parse(at)) {
      return yield* Effect.fail(new CheckoutLinkInvalid())
    }
    return row
  })

export const returnUrlFor = (returnUrl: string, paymentId: string): string => {
  const url = new URL(returnUrl)
  url.searchParams.set("payment_id", paymentId)
  return url.toString()
}
