import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { EmailUnavailableError, InternalError, RateLimitedError, ValidationFailedError, requestErrors } from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

// Surrounding spaces are tolerated so a pasted address is not refused before
// the handler trims and lowercases it; the local part still cannot hold a space.
export const EmailAddress = Schema.String.pipe(
  Schema.check(Schema.isMaxLength(260)),
  Schema.check(Schema.isPattern(/^\s*[^\s@]+@[^\s@]+\.[^\s@]{2,}\s*$/u))
)

export type EmailAddress = typeof EmailAddress.Type

export const EmailLinkRequest = Schema.Struct({ email: EmailAddress })

export type EmailLinkRequest = typeof EmailLinkRequest.Type

/**
 * The same answer whether or not the address belongs to a merchant, so the
 * form cannot be used to discover who has an account.
 */
export const EmailLinkSent = Schema.Struct({ sent: Schema.Literal(true) })

export type EmailLinkSent = typeof EmailLinkSent.Type

export const SignedOut = Schema.Struct({ signedOut: Schema.Literal(true) })

export type SignedOut = typeof SignedOut.Type

export const SignInCallbackQuery = Schema.Struct({ token: Schema.NonEmptyString })

export type SignInCallbackQuery = typeof SignInCallbackQuery.Type

export const AuthGroup = HttpApiGroup.make("auth").add(
  HttpApiEndpoint.post("requestEmailLink", "/v1/auth/email-link", {
    headers: IdempotentHeaders,
    payload: EmailLinkRequest.pipe(HttpApiSchema.asJson()),
    success: EmailLinkSent,
    error: [ValidationFailedError, RateLimitedError, EmailUnavailableError, ...requestErrors]
  }),
  HttpApiEndpoint.post("signOut", "/v1/auth/sign-out", {
    headers: IdempotentHeaders,
    success: SignedOut,
    error: [RateLimitedError, ...requestErrors]
  })
)

/**
 * The link in the sign-in email lands here in a browser, so the route verifies
 * the token and answers with a redirect and a session cookie instead of a JSON
 * body. Programmatic clients never call it, which is why it is not part of the
 * SDK surface.
 */
export const AuthCallbackGroup = HttpApiGroup.make("authCallback").add(
  HttpApiEndpoint.get("callback", "/auth/callback", {
    query: SignInCallbackQuery,
    success: Schema.Void,
    error: [ValidationFailedError, InternalError]
  })
)
