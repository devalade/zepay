import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Redacted, Schema } from "effect"
import { FailureBlock } from "#components/FailureBlock"
import { CheckIcon, KeysIcon, LogoMark, ShieldIcon } from "#components/Icons"
import { ZepayFailure } from "#sdk/Zepay"
import { keyProblem } from "./key.ts"
import { AuthSession } from "./Session.ts"

export const SignInMessage = UiSchema.TaggedEnum({
  UpdatedKey: { value: Schema.Redacted(Schema.String) },
  SubmittedKey: {},
  SucceededSignIn: {},
  FailedSignIn: { failure: ZepayFailure }
})

export type SignInMessage = typeof SignInMessage.Type

export class SubmitSecretKey extends Command.Service<SubmitSecretKey>()("dashboard/SubmitSecretKey", {
  args: { key: Schema.Redacted(Schema.String) },
  success: SignInMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const session = yield* AuthSession
      return ({ key }) =>
        session.signIn(Redacted.value(key)).pipe(
          Effect.match({
            onSuccess: () => SignInMessage.SucceededSignIn(),
            onFailure: (failure) => SignInMessage.FailedSignIn({ failure })
          })
        )
    })
  )
}

const SignInModel = Schema.Struct({
  key: Schema.Redacted(Schema.String),
  submitting: Schema.Boolean,
  failure: Schema.Option(ZepayFailure)
})

export const SignInNoDeps = Html.component({
  name: "SignIn",
  model: SignInModel,
  message: SignInMessage
}).make({
  init: () => ({ key: Redacted.make(""), submitting: false, failure: Option.none() }),
  update: ($, message) =>
    SignInMessage.match(message, {
      UpdatedKey: ({ value }) => $.set({ ...$.model, key: value, failure: Option.none() }),
      SubmittedKey: () =>
        $.model.submitting || keyProblem(Redacted.value($.model.key)) !== undefined
          ? $.model
          : $.set({ ...$.model, submitting: true, failure: Option.none() }).run(
              SubmitSecretKey.make({ key: $.model.key })
            ),
      // The page reloads on success, so the model only has to stay honest about
      // the request it just finished.
      SucceededSignIn: () => $.set({ ...$.model, submitting: false }),
      FailedSignIn: ({ failure }) => $.set({ ...$.model, submitting: false, failure: Option.some(failure) })
    }),
  head: () => [Head.title("Sign in")],
  view: (h, model) => {
    const typed = Redacted.value(model.key)
    const problem = keyProblem(typed)
    // An untouched field is not an error: the hint only turns red once
    // something has been typed.
    const message = typed === "" ? undefined : problem
    return h.main.class("signin").children(
      h.section.class("signin-brand-panel").children(
        h.div.class("brand").children(
          h.span.class("brand-mark").children(LogoMark(h)),
          h.span.class("brand-name").children("Zepay")
        ),
        h.div.class("signin-pitch").children(
          h.h1.children("One console for every payment."),
          h.p.children(
            "Route each payment to the provider account most likely to approve it, retry elsewhere when it is safe, and read one outcome in one error language."
          ),
          h.div.class("signin-proof").children(
            h.span.children(ShieldIcon(h), "Failover on retryable failures"),
            h.span.children(CheckIcon(h), "One routing reason per attempt"),
            h.span.children(KeysIcon(h), "Your key never leaves this tab")
          )
        ),
        h.p.class("signin-proof").children("Test and live keys · NGN, GHS, KES, XOF, EUR, USD")
      ),
      h.div.class("signin-main").children(
        h.div.class("signin-card").children(
          h.div.class("brand").children(
            h.span.class("brand-mark").children(LogoMark(h)),
            h.span.class("brand-name").children("Zepay")
          ),
          h.h1.children("Welcome back."),
          h.p.class("hint").children(
            "Sign in with the secret key of the merchant you want to work on. The key stays in this browser tab only: it is never written to the URL, a log, or local storage."
          ),
          h.form
            .class("signin-form")
            .on("submit", SignInMessage.SubmittedKey())
            .children(
              h.label.class("field").children(
                h.span.children("Secret key"),
                h.input
                  .attr("name", "key")
                  .attr("type", "password")
                  .attr("aria-label", "Secret key")
                  .attr("autocomplete", "off")
                  .attr("spellcheck", "false")
                  .attr("placeholder", "Paste your secret key")
                  .value(Redacted.value(model.key))
                  .on("input", ({ value }) => SignInMessage.UpdatedKey({ value: Redacted.make(value) }))
              ),
              h.p
                .class(message === undefined ? "signin-hint" : "signin-problem")
                .attr("role", "status")
                .children(
                  message ??
                    (model.submitting ? "Checking the key against the API…" : "Paste a key to continue.")
                ),
              h.button
                .attr("type", "submit")
                .attr("disabled", problem !== undefined || model.submitting ? "true" : undefined)
                .children(model.submitting ? "Checking…" : "Sign in")
            ),
          Option.match(model.failure, {
            onNone: () => undefined,
            onSome: (failure) => FailureBlock(h, failure)
          }),
          h.div.class("signin-demo").children(
            h.span.children("No key yet?"),
            h.a.attr("href", "?mock=1").children("View demo data")
          ),
          h.p.class("footnote").children(
            "Demo data is realistic but local: nothing on those pages reaches the API."
          )
        )
      )
    )
  }
})

export const SignIn = SignInNoDeps.pipe(Component.provide([SubmitSecretKey.layer]))
