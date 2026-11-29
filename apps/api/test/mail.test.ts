import { it, expect } from "vitest"
import { Effect } from "effect"
import { EmailUnavailable, httpStatus, isRetryable, toPublicCode } from "@zepay/domain"
import { toWireError } from "@zepay/api-spec"
import { Mailer, MailerFailure, deliverMail } from "../src/mail/mailer.ts"
import type { Mail } from "../src/mail/mailer.ts"

const mail: Mail = {
  to: "ada@example.com",
  subject: "Your Zepay sign-in link",
  text: "Sign in",
  html: "<p>Sign in</p>"
}

const providerMessage = "email sending not authorized for subdomain"

const refusingMailer = Mailer.of({
  send: () => Effect.fail(new MailerFailure({ reason: providerMessage }))
})

it("turns a provider refusal into the published email error, not a defect", async () => {
  const error = await Effect.runPromise(Effect.flip(deliverMail(refusingMailer, mail)))
  expect(error).toBeInstanceOf(EmailUnavailable)
  expect(error._tag).toBe("EmailUnavailable")
})

it("publishes email_unavailable as a retryable 503", () => {
  const error = new EmailUnavailable()
  const wire = toWireError(error, { traceId: "trace-mail" })

  expect(toPublicCode(error)).toBe("email_unavailable")
  expect(httpStatus(error)).toBe(503)
  expect(isRetryable(error)).toBe(true)
  expect(wire.status).toBe(503)
  expect(wire.body.error.code).toBe("email_unavailable")
  expect(wire.body.error.retryable).toBe(true)
  // The provider's own wording never reaches the caller.
  expect(JSON.stringify(wire.body)).not.toContain(providerMessage)
})

it("passes a delivered message through", async () => {
  let sent: Mail | undefined
  const mailer = Mailer.of({
    send: (message) =>
      Effect.sync(() => {
        sent = message
      })
  })

  await Effect.runPromise(deliverMail(mailer, mail))

  expect(sent).toEqual(mail)
})
