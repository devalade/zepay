import { Effect } from "effect"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentMerchant, CurrentSession, sessionCookie, sessionCookieName, ZepayApi } from "@zepay/api-spec"
import type { ConfirmationSent, Confirmed, EmailLinkSent, SignedOut } from "@zepay/api-spec"
import { EmailUnavailable, Forbidden, RateLimited, sellerCountryFrom } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { claimSignInLink, bumpAuthAttempt, findSignInLink, insertSignInLink, setSessionMode } from "../db/sessions.ts"
import { findMerchant, hasLiveSecretKey } from "../db/merchants.ts"
import { confirmWithCode, newCode } from "../auth/confirmation.ts"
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
import { dayMs, windowStartOf } from "./limits.ts"
import { run } from "./payments.ts"
import { absoluteUrl, originOf } from "./origin.ts"
import { sellerRecord } from "../telemetry/sellers.ts"
import { tellSecurity } from "../telemetry/security.ts"
import type { SecurityNews } from "../telemetry/security.ts"
import { reporterOf } from "../telemetry/send.ts"
import { addressOf, countryOf } from "./visitor.ts"

const emailLinkLimit = 5
const addressLinkLimit = 20
const codeLimit = 5
const codeDayLimit = 20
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

const codeMail = (code: string) => ({
  subject: `${code} is your Zepay code`,
  text: `Your Zepay code is ${code}\n\nType it in Zepay to confirm sending live money or changing live provider keys. It expires in 10 minutes. Never give it to anyone. If you did not ask for it, someone may be using your account. Sign out of Zepay, then sign in again.`,
  html: [
    `<p>Your Zepay code is <strong>${code}</strong></p>`,
    "<p>Type it in Zepay to confirm sending live money or changing live provider keys. It expires in 10 minutes. Never give it to anyone.</p>",
    "<p>If you did not ask for it, someone may be using your account. Sign out of Zepay, then sign in again.</p>"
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
    .handle("sendCode", () =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const mailer = yield* Mailer
          const merchantId = yield* CurrentMerchant
          const session = yield* CurrentSession
          if (session === undefined) {
            return yield* Effect.fail(new Forbidden())
          }
          const at = yield* nowIso
          const lately = yield* bumpAuthAttempt(env.DB, `code:${merchantId}`, windowStartOf(at))
          const today = yield* bumpAuthAttempt(env.DB, `code-day:${merchantId}`, windowStartOf(at, dayMs))
          if (lately > codeLimit || today > codeDayLimit) {
            return yield* Effect.fail(new RateLimited())
          }
          const merchant = yield* findMerchant(env.DB, merchantId)
          if (merchant === undefined || merchant.email === null) {
            return yield* Effect.fail(new EmailUnavailable())
          }
          yield* deliverMail(mailer, { to: merchant.email, ...codeMail(yield* newCode(env.DB, session, at)) })
          return { sent: true } satisfies ConfirmationSent
        })
      )
    )
    .handle("confirm", ({ payload }) =>
      run(
        Effect.gen(function* () {
          const env = yield* Bindings
          const merchantId = yield* CurrentMerchant
          const session = yield* CurrentSession
          if (session === undefined) {
            return yield* Effect.fail(new Forbidden())
          }
          yield* confirmWithCode(env.DB, session, payload.code, yield* nowIso).pipe(
            Effect.tapError(() =>
              Effect.sync(() =>
                tellSecurity(env, {
                  what: "code_refused",
                  severity: "warn",
                  body: "Someone typed a wrong or expired code in a signed-in browser",
                  merchantId
                })
              )
            )
          )
          return { confirmed: true } satisfies Confirmed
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
