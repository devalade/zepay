import { Context, Effect, Layer, Schema } from "effect"
import { EmailUnavailable } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { insertOutboxMail } from "../db/mail.ts"
import { nowIso } from "../time.ts"

export const mailFrom = "no-reply@zepay.zecreator.com"

export const Mail = Schema.Struct({
  to: Schema.String,
  subject: Schema.String,
  text: Schema.String,
  html: Schema.String
})

export type Mail = typeof Mail.Type

export class MailerFailure extends Schema.TaggedError<MailerFailure>()("MailerFailure", {
  reason: Schema.String
}) {}

export class Mailer extends Context.Service<Mailer, {
  readonly send: (mail: Mail) => Effect.Effect<void, MailerFailure>
}>()("zepay/api/Mailer") {}

/**
 * Dev and test never send real mail: a captured message is logged and kept in
 * the local outbox so a developer can open the sign-in link and the suite can
 * read it. Production uses the Email Service binding from `mailFrom` only.
 */
const logMailer = (db: D1Database): Mailer["Service"] => ({
  send: (mail) =>
    Effect.gen(function* () {
      yield* insertOutboxMail(db, { to: mail.to, subject: mail.subject, body: mail.text, at: yield* nowIso })
      yield* Effect.logInfo(`mail to ${mail.to}: ${mail.subject}\n${mail.text}`)
    })
})

const cloudflareMailer = (email: SendEmail): Mailer["Service"] => ({
  send: (mail) =>
    Effect.tryPromise({
      try: () =>
        email.send({
          from: { email: mailFrom, name: "Zepay" },
          to: mail.to,
          subject: mail.subject,
          text: mail.text,
          html: mail.html
        }),
      catch: (cause) => new MailerFailure({ reason: cause instanceof Error ? cause.message : String(cause) })
    })
})

const mailerFor = (env: Env): Mailer["Service"] =>
  env.MAIL_CAPTURE === "1" ? logMailer(env.DB) : cloudflareMailer(env.EMAIL)

export const MailerLive = Layer.effect(
  Mailer,
  Effect.map(Bindings, (env) => mailerFor(env))
)

/**
 * The one place a send refusal becomes a published error. The provider's own
 * wording goes to the server log only, so it never reaches a shopper or a
 * seller.
 */
export const deliverMail = (
  mailer: Mailer["Service"],
  mail: Mail
): Effect.Effect<void, EmailUnavailable> =>
  mailer.send(mail).pipe(
    Effect.catchTag("MailerFailure", (failure) =>
      Effect.logError(`mail to ${mail.to} failed: ${failure.reason}`).pipe(
        Effect.andThen(Effect.fail(new EmailUnavailable()))
      )
    )
  )
