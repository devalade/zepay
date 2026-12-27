import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { ConfirmationCodeInvalidError, EmailUnavailableError, ForbiddenError, InternalError, RateLimitedError, ValidationFailedError, requestErrors } from "./errors.ts"
import { MerchantAuth } from "./auth.ts"
import { ApiKeyMode, IdempotentHeaders } from "./wire.ts"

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

/** What a signed-in browser looks at and works in. A key says its own mode and cannot switch. */
export const ModeSwitchRequest = Schema.Struct({ mode: ApiKeyMode })

export type ModeSwitchRequest = typeof ModeSwitchRequest.Type

export const ConfirmationSent = Schema.Struct({ sent: Schema.Literal(true) })

export type ConfirmationSent = typeof ConfirmationSent.Type

export const ConfirmationRequest = Schema.Struct({
  code: Schema.String.pipe(Schema.check(Schema.isPattern(/^\d{6}$/u)))
})

export type ConfirmationRequest = typeof ConfirmationRequest.Type

export const Confirmed = Schema.Struct({ confirmed: Schema.Literal(true) })

export type Confirmed = typeof Confirmed.Type

export const SignInCallbackQuery = Schema.Struct({ token: Schema.NonEmptyString })

export type SignInCallbackQuery = typeof SignInCallbackQuery.Type

export const AuthGroup = HttpApiGroup.make("auth").add(
  HttpApiEndpoint.post("requestEmailLink", "/v1/auth/email-link", {
    headers: IdempotentHeaders,
    payload: EmailLinkRequest.pipe(HttpApiSchema.asJson()),
    success: EmailLinkSent,
    error: [ValidationFailedError, RateLimitedError, EmailUnavailableError, ...requestErrors]
  }),
  HttpApiEndpoint.put("switchMode", "/v1/auth/mode", {
    headers: IdempotentHeaders,
    payload: ModeSwitchRequest.pipe(HttpApiSchema.asJson()),
    success: ModeSwitchRequest,
    error: [ForbiddenError, ...requestErrors]
  }).middleware(MerchantAuth),
  // Both are for a signed-in browser. A key is never asked for a code.
  HttpApiEndpoint.post("sendCode", "/v1/auth/confirmation", {
    headers: IdempotentHeaders,
    success: ConfirmationSent,
    error: [EmailUnavailableError, ...requestErrors]
  }).middleware(MerchantAuth),
  HttpApiEndpoint.put("confirm", "/v1/auth/confirmation", {
    headers: IdempotentHeaders,
    payload: ConfirmationRequest.pipe(HttpApiSchema.asJson()),
    success: Confirmed,
    error: [ConfirmationCodeInvalidError, ValidationFailedError, ...requestErrors]
  }).middleware(MerchantAuth),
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
