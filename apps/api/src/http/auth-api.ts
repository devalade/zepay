import { Effect } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentMerchant, sessionCookie, sessionCookieName, ZepayApi } from "@zepay/api-spec"
import type { EmailLinkSent, SignedOut } from "@zepay/api-spec"
import { Forbidden, RateLimited, sellerCountryFrom } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { claimSignInLink, bumpAuthAttempt, findSignInLink, insertSignInLink, setSessionMode } from "../db/sessions.ts"
import { hasLiveSecretKey } from "../db/merchants.ts"
import { signUpSeller } from "../auth/sellers.ts"
import { vaultKeyOf } from "../sealing.ts"
import {
  createSession,
  expiresAtOf,
  linkLifetimeMs,
  randomToken,
  revokeSession,
  sessionLifetimeMs
} from "../auth/sessions.ts"
import { hashApiKey } from "../auth/keys.ts"
import { Mailer, deliverMail } from "../mail/mailer.ts"
import { nowIso } from "../time.ts"
import { windowStartOf } from "./limits.ts"
import { run } from "./payments.ts"
import { absoluteUrl, originOf } from "./origin.ts"
import { sellerRecord } from "../telemetry/sellers.ts"
import { tellSecurity } from "../telemetry/security.ts"
import type { SecurityNews } from "../telemetry/security.ts"
import { reporterOf } from "../telemetry/send.ts"
import { addressOf, countryOf } from "./visitor.ts"

const emailLinkLimit = 5
const addressLinkLimit = 20
const invalidLinkPath = "/?link=invalid"

const linkRefused = {
  what: "sign_in_refused",
  severity: "warn",
  body: "Someone opened a sign-in link that is used, expired or made up"
} satisfies SecurityNews

const normalizeEmail = (email: string): string => email.trim().toLowerCase()

const signInMail = (link: string) => ({
  subject: "Your Zepay sign-in link",
  text: `Sign in to Zepay: ${link}\n\nThe link works once and expires in 15 minutes. If you did not ask for it, ignore this email.`,
  html: [
    `<p><a href="${link}">Sign in to Zepay</a></p>`,
    "<p>The link works once and expires in 15 minutes. If you did not ask for it, ignore this email.</p>"
  ].join("")
})

const redirect = (location: string, token?: string): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  const response = HttpServerResponse.redirect(location)
  return token === undefined
    ? Effect.succeed(response)
    : HttpServerResponse.setCookie(response, sessionCookieName, token, {
        httpOnly: true,
        secure: true,
        sameSite: "lax",
        path: "/",
        maxAge: sessionLifetimeMs
      }).pipe(Effect.orDie)
}

export const AuthLive = HttpApiBuilder.group(ZepayApi, "auth", (handlers) =>
  handlers
    .handle("requestEmailLink", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const mailer = yield* Mailer
          const request = yield* HttpServerRequest.HttpServerRequest
          const email = normalizeEmail(payload.email)
          const at = yield* nowIso
          const windowStart = windowStartOf(at)
          const byEmail = yield* bumpAuthAttempt(env.DB, `email:${email}`, windowStart)
          const byAddress = yield* bumpAuthAttempt(env.DB, `address:${addressOf(request) ?? "unknown"}`, windowStart)
          if (byEmail === emailLinkLimit + 1 || byAddress === addressLinkLimit + 1) {
            tellSecurity(env, {
              what: "sign_in_limited",
              severity: "warn",
              body: "Someone asked for too many sign-in links and was stopped",
              alert: true
            })
          }
          if (byEmail > emailLinkLimit || byAddress > addressLinkLimit) {
            return yield* Effect.fail(new RateLimited())
          }
          const token = randomToken()
          yield* insertSignInLink(env.DB, {
            tokenHash: yield* hashApiKey(token),
            email,
            at,
            expiresAt: expiresAtOf(at, linkLifetimeMs)
          })
          const link = absoluteUrl(originOf(request), `/auth/callback?token=${token}`)
          yield* deliverMail(mailer, { to: email, ...signInMail(link) })
          return { sent: true } satisfies EmailLinkSent
        })
      )
    )
    .handle("switchMode", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const request = yield* HttpServerRequest.HttpServerRequest
          const token = request.cookies[sessionCookieName]
          // A browser signed in by email sends an empty bearer beside its cookie.
          const byKey = token === undefined || /^Bearer\s+\S/u.test(request.headers["authorization"] ?? "")
          const allowed = payload.mode === "test" || (yield* hasLiveSecretKey(env.DB, yield* CurrentMerchant))
          if (byKey || !allowed) {
            return yield* Effect.fail(new Forbidden())
          }
          yield* setSessionMode(env.DB, yield* hashApiKey(token), payload.mode)
          return payload
        })
      )
    )
    .handle("signOut", () =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const request = yield* HttpServerRequest.HttpServerRequest
          const token = request.cookies[sessionCookieName]
          if (token !== undefined) {
            yield* revokeSession(env.DB, token)
          }
          yield* HttpApiBuilder.securitySetCookie(sessionCookie, "", { path: "/", maxAge: 0 })
          return { signedOut: true } satisfies SignedOut
        })
      )
    )
)

export const AuthCallbackLive = HttpApiBuilder.group(ZepayApi, "authCallback", (handlers) =>
  handlers.handleRaw("callback", ({ query }) =>
    Effect.gen(function* () {
      const env = yield* Bindings
      const request = yield* HttpServerRequest.HttpServerRequest
      const at = yield* nowIso
      const tokenHash = yield* hashApiKey(query.token)
      const link = yield* findSignInLink(env.DB, tokenHash)
      if (link === undefined || link.used_at !== null || Date.parse(link.expires_at) <= Date.parse(at)) {
        tellSecurity(env, linkRefused)
        return yield* redirect(invalidLinkPath)
      }
      const claimed = yield* claimSignInLink(env.DB, tokenHash, at)
      if (claimed === 0) {
        tellSecurity(env, linkRefused)
        return yield* redirect(invalidLinkPath)
      }
      const seller = yield* signUpSeller(env.DB, link.email, sellerCountryFrom(countryOf(request)), at, vaultKeyOf(env))
      if (seller.created) {
        reporterOf(env)(async () => [sellerRecord("signed_up", "A seller signed up", seller.merchantId)])
      }
      tellSecurity(env, {
        what: "signed_in",
        severity: "info",
        body: "A seller signed in",
        merchantId: seller.merchantId,
        attributes: { "zepay.country": countryOf(request) }
      })
      const session = yield* createSession(env.DB, seller.merchantId, "test", at)
      return yield* redirect("/", session.token)
    })
  )
)
