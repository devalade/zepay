import { Context } from "effect"
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api"
import type { MerchantId } from "@zepay/domain"
import { UnauthorizedError } from "./errors.ts"
import type { ApiKeyMode } from "./wire.ts"

export class CurrentMerchant extends Context.Service<CurrentMerchant, MerchantId>()("zepay/api/CurrentMerchant") {}

export class CurrentKeyMode extends Context.Service<CurrentKeyMode, ApiKeyMode>()("zepay/api/CurrentKeyMode") {}

/** The signed-in browser behind a request. */
export interface SessionIdentity {
  readonly tokenHash: string
  /** Whether it proved a few minutes ago that it can read the seller's email. */
  readonly confirmed: boolean
}

/** Absent when the request came with an API key. */
export class CurrentSession extends Context.Service<CurrentSession, SessionIdentity | undefined>()(
  "zepay/api/CurrentSession"
) {}

export const sessionCookieName = "zepay_session"

/**
 * The portal's session, sent as an HttpOnly cookie. A merchant route accepts
 * this cookie or a bearer key: the cookie is for the console, the key is for a
 * server or a script.
 */
export const sessionCookie = HttpApiSecurity.apiKey({ in: "cookie", key: sessionCookieName })

export class MerchantAuth extends HttpApiMiddleware.Service<
  MerchantAuth,
  { provides: CurrentMerchant | CurrentKeyMode | CurrentSession }
>()("ZepayMerchantAuth", {
  error: UnauthorizedError,
  security: { merchantKey: HttpApiSecurity.bearer, sessionCookie }
}) {}

export class PublishableKeyAuth extends HttpApiMiddleware.Service<
  PublishableKeyAuth,
  { provides: CurrentMerchant | CurrentKeyMode }
>()("ZepayPublishableKeyAuth", {
  error: UnauthorizedError,
  security: { publishableKey: HttpApiSecurity.bearer }
}) {}

export class OperatorAuth extends HttpApiMiddleware.Service<OperatorAuth>()("ZepayOperatorAuth", {
  error: UnauthorizedError,
  security: { operatorToken: HttpApiSecurity.bearer }
}) {}
