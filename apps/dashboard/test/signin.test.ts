// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect, Option, Redacted } from "effect"
import { ApiError } from "@zepay/sdk"
import { SecretField, SecretFieldEvents } from "@zepay/ui"
import {
  SendEmailLink,
  SignInMessage,
  SignInNoDeps,
  SubmitSecretKey
} from "../src/auth/SignIn.ts"
import { emailProblem, normalizeEmail } from "../src/auth/email.ts"
import {
  clearStoredKey,
  isSecretKey,
  keyProblem,
  readStoredKey,
  sessionStorageKey,
  storeKey
} from "../src/auth/key.ts"

const secret = "sk_test_0123456789abcdef0123456789abcdef0123456789abcdef"

const rejected = new ApiError({
  type: "Unauthorized",
  code: "unauthorized",
  message: "The API key is missing or invalid.",
  retryable: false,
  declineCode: Option.none(),
  attemptId: Option.none(),
  traceId: "trc_01J8Z3K4M5N6P7Q8R9S0T1V2W",
  docUrl: "https://zepay.zecreator.com/docs/errors#unauthorized"
})

it.effect("speaks to a seller on the left panel, not a developer", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SignInNoDeps, {})

    s.expect(Locator.text("Sell online. Get paid.")).toExist()
    s.expect(Locator.text("Sell a product or a subscription")).toExist()
    s.expect(Locator.text("Take cards and mobile money")).toExist()
    s.expect(Locator.text("See every payment and subscriber in one place")).toExist()
    s.expect(Locator.text("Failover on retryable failures")).toBeAbsent()
    s.expect(Locator.text("One routing reason per attempt")).toBeAbsent()
    s.expect(Locator.text("Test and live keys · NGN, GHS, KES, XOF, EUR, USD")).toBeAbsent()
  }))

it.effect("checks a pasted key's shape and keeps it in session storage only", () =>
  Effect.gen(function* () {
    const storage = window.sessionStorage
    storage.clear()

    yield* Effect.sync(() => {
      if (keyProblem("") === undefined) {
        throw new Error("an empty key must be refused")
      }
      if (keyProblem("pk_test_0123456789abcdef") === undefined) {
        throw new Error("a publishable key must not open the console")
      }
      if (keyProblem("sk_test_short") === undefined) {
        throw new Error("a truncated key must be refused")
      }
      if (!isSecretKey(` ${secret} `)) {
        throw new Error("a pasted key is trimmed, not rewritten")
      }
      storeKey(storage, secret)
      if (readStoredKey(storage) !== secret) {
        throw new Error("the key must come back from session storage")
      }
      if (window.localStorage.getItem(sessionStorageKey) !== null) {
        throw new Error("the key must never reach local storage")
      }
      storage.setItem(sessionStorageKey, "pk_test_0123456789abcdef")
      if (readStoredKey(storage) !== undefined) {
        throw new Error("a stored value that is not a secret key must not sign anyone in")
      }
      clearStoredKey(storage)
      if (readStoredKey(storage) !== undefined) {
        throw new Error("signing out must drop the key")
      }
    })
  }))

it.effect("checks an email address before asking the API to send a link", () =>
  Effect.gen(function* () {
    yield* Effect.sync(() => {
      if (emailProblem("") === undefined) {
        throw new Error("an empty address must be refused")
      }
      if (emailProblem("ada") === undefined) {
        throw new Error("an address without a domain must be refused")
      }
      if (emailProblem("ada@example") === undefined) {
        throw new Error("an address without a suffix must be refused")
      }
      if (emailProblem("ada@example.com") !== undefined) {
        throw new Error("a complete address must be accepted")
      }
      if (normalizeEmail("  ada@example.com ") !== "ada@example.com") {
        throw new Error("an address is trimmed before it is sent")
      }
    })
  }))

it.effect("asks the API for a sign-in link from the email form", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SignInNoDeps, {})

    s.expect(HtmlLocator.role("button", { name: "Email me a sign-in link" })).toBeDisabled()
    s.type(HtmlLocator.label("Email"), "ada@example.com")
    s.click(HtmlLocator.role("button", { name: "Email me a sign-in link" }))
      .expectExact(SendEmailLink.make({ email: "ada@example.com" }))
      .resolve(SendEmailLink, SignInMessage.SucceededEmailLink())

    s.expect(Locator.text("Check your inbox.")).toExist()
    s.expect(Locator.text("ada@example.com")).toExist()
    s.expect(Locator.text("expires in 15 minutes")).toExist()
  }))

it.effect("keeps the key form one click away and shows a wrong key's typed error", () =>
  Effect.gen(function* () {
    const s = yield* HtmlScene.make(SignInNoDeps, {})

    s.expect(Locator.text("Sign in with an email link. No password to remember.")).toExist()
    s.click(HtmlLocator.role("button", { name: "Use a secret key instead" }))
    s.expect(Locator.text("Paste your secret key to sign in.")).toExist()
    s.expect(HtmlLocator.role("button", { name: "Sign in" })).toBeDisabled()

    s.childEmit(SecretField, "secret", SecretFieldEvents.Updated({ value: "sk_live_" }))
    s.expect(HtmlLocator.role("button", { name: "Sign in" })).toBeDisabled()

    s.childEmit(SecretField, "secret", SecretFieldEvents.Updated({ value: secret }))
    s.click(HtmlLocator.role("button", { name: "Sign in" }))
      .expectExact(SubmitSecretKey.make({ key: Redacted.make(secret) }))
      .resolve(SubmitSecretKey, SignInMessage.FailedSignIn({ failure: rejected }))
    // The API's own error reaches the screen: no generic "something went wrong".
    s.expect(Locator.text("The key is missing or not valid")).toExist()
    s.expect(Locator.text("unauthorized")).toExist()
  }))
