import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Redacted, Schema } from "effect"
import { Button, Icon, SecretField, TextField } from "@zepay/ui"
import { FailureBlock } from "#components/FailureBlock"
import { ZepayFailure } from "#sdk/Zepay"
import { emailProblem, normalizeEmail } from "./email.ts"
import { keyProblem } from "./key.ts"
import { AuthSession } from "./Session.ts"

export const SignInMessage = UiSchema.TaggedEnum({
  UpdatedEmail: { value: Schema.String },
  SubmittedEmail: {},
  SucceededEmailLink: {},
  FailedEmailLink: { failure: ZepayFailure },
  ShowKeyForm: {},
  ShowEmailForm: {},
  UpdatedKey: { value: Schema.Redacted(Schema.String) },
  SubmittedKey: {},
  SucceededSignIn: {},
  FailedSignIn: { failure: ZepayFailure }
})

export type SignInMessage = typeof SignInMessage.Type

export class SendEmailLink extends Command.Service<SendEmailLink>()("dashboard/SendEmailLink", {
  args: { email: Schema.String },
  success: SignInMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const session = yield* AuthSession
      return ({ email }) =>
        session.sendLink(email).pipe(
          Effect.match({
            onSuccess: () => SignInMessage.SucceededEmailLink(),
            onFailure: (failure) => SignInMessage.FailedEmailLink({ failure })
          })
        )
    })
  )
}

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
  mode: Schema.Literals(["email", "key"]),
  email: Schema.String,
  key: Schema.Redacted(Schema.String),
  submitting: Schema.Boolean,
  sent: Schema.Boolean,
  failure: Schema.Option(ZepayFailure)
})

export const SignInNoDeps = Html.component({
  name: "SignIn",
  props: Schema.Struct({ linkInvalid: Schema.optionalKey(Schema.Boolean) }),
  model: SignInModel,
  message: SignInMessage
}).make({
  init: () => ({
    mode: "email",
    email: "",
    key: Redacted.make(""),
    submitting: false,
    sent: false,
    failure: Option.none()
  }),
  update: ($, message) =>
    SignInMessage.match(message, {
      UpdatedEmail: ({ value }) =>
        $.set({ ...$.model, email: value, sent: false, failure: Option.none() }),
      SubmittedEmail: () =>
        $.model.submitting || emailProblem($.model.email) !== undefined
          ? $.model
          : $.set({ ...$.model, submitting: true, sent: false, failure: Option.none() }).run(
              SendEmailLink.make({ email: normalizeEmail($.model.email) })
            ),
      SucceededEmailLink: () => $.set({ ...$.model, submitting: false, sent: true }),
      FailedEmailLink: ({ failure }) => $.set({ ...$.model, submitting: false, failure: Option.some(failure) }),
      ShowKeyForm: () => $.set({ ...$.model, mode: "key", sent: false, failure: Option.none() }),
      ShowEmailForm: () => $.set({ ...$.model, mode: "email", failure: Option.none() }),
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
    const emailIssue = emailProblem(model.email)
    const emailError = model.email === "" ? undefined : emailIssue

    const emailForm = model.sent
      ? h.div.class("signin-sent").attr("role", "status").children(
          h.span.class("signin-sent-icon").children(Icon(h, { name: "mail", size: 18 })),
          h.div.children(
            h.p.class("signin-sent-title").children("Check your inbox."),
            h.p.class("signin-sent-detail").children(
              `We sent a sign-in link to ${normalizeEmail(model.email)}. It works once and expires in 15 minutes.`
            )
          ),
          Button(h, {
            label: "Use a different email",
            variant: "ghost",
            size: "sm"
          }).on("click", SignInMessage.ShowEmailForm())
        )
      : h.form
          .class("ds-form")
          .on("submit", SignInMessage.SubmittedEmail())
          .children(
            TextField(h, {
              name: "email",
              label: "Email",
              type: "email",
              value: model.email,
              placeholder: "you@company.com",
              autoComplete: "email",
              ...(emailError === undefined ? undefined : { invalid: emailError }),
              onInput: (value) => SignInMessage.UpdatedEmail({ value })
            }),
            h.div.class("ds-form-actions").children(
              Button(h, {
                label: model.submitting ? "Sending the link" : "Email me a sign-in link",
                type: "submit",
                variant: "primary",
                loading: model.submitting,
                disabled: emailIssue !== undefined || model.submitting,
                block: true
              })
            )
          )

    const keyForm = h.form
      .class("ds-form")
      .on("submit", SignInMessage.SubmittedKey())
      .children(
        SecretField(h, {
          key: "secret",
          props: {
            name: "key",
            label: "Secret key",
            value: typed,
            hint: "Kept in this tab until you sign out.",
            invalid: message ?? "",
            placeholder: "sk_test_…",
            autoComplete: "off"
          },
          onEmit: ({ value }) => SignInMessage.UpdatedKey({ value: Redacted.make(value) })
        }),
        h.div.class("ds-form-actions").children(
          Button(h, {
            label: model.submitting ? "Checking key" : "Sign in",
            type: "submit",
            variant: "primary",
            loading: model.submitting,
            disabled: problem !== undefined || model.submitting,
            block: true
          })
        )
      )

    return h.main.class("signin").children(
      h.section.class("signin-brand-panel").children(
        h.a.class("brand").attr("href", "/").children(
          h.span.class("brand-mark").children(Icon(h, { name: "routing", size: 18 })),
          h.span.class("brand-name").children("Zepay")
        ),
        h.div.class("signin-pitch").children(
          h.h1.children("One console for every payment."),
          h.p.children(
            "Route each payment to the provider account most likely to approve it, retry elsewhere when it is safe, and read one outcome in one error language."
          ),
          h.div.class("signin-proof").children(
            h.span.children(Icon(h, { name: "shield", size: 16 }), "Failover on retryable failures"),
            h.span.children(Icon(h, { name: "routing", size: 16 }), "One routing reason per attempt"),
            h.span.children(Icon(h, { name: "keys", size: 16 }), "A sign-in link or your own secret key")
          )
        ),
        h.p.class("signin-proof").children("Test and live keys · NGN, GHS, KES, XOF, EUR, USD")
      ),
      h.div.class("signin-main").children(
        h.div.class("signin-card").children(
          h.a.class("brand").attr("href", "/").children(
            h.span.class("brand-mark").children(Icon(h, { name: "routing", size: 18 })),
            h.span.class("brand-name").children("Zepay")
          ),
          h.h1.children("Welcome back."),
          h.p.class("signin-lead").children(
            model.mode === "email"
              ? "Sign in with an email link. No password to remember."
              : "Paste your secret key to sign in."
          ),
          h.props.linkInvalid === true && model.mode === "email" && !model.sent
            ? h.p.class("signin-note").attr("role", "alert").children(
                Icon(h, { name: "alertDiamond", size: 16 }),
                "That link is no longer valid. Ask for a new one."
              )
            : undefined,
          model.mode === "email" ? emailForm : keyForm,
          h.div.class("signin-switch").children(
            Button(h, {
              label: model.mode === "email" ? "Use a secret key instead" : "Use an email link instead",
              variant: "ghost",
              size: "sm"
            }).on(
              "click",
              model.mode === "email" ? SignInMessage.ShowKeyForm() : SignInMessage.ShowEmailForm()
            )
          ),
          Option.match(model.failure, {
            onNone: () => undefined,
            onSome: (failure) => FailureBlock(h, failure)
          }),
          h.div.class("signin-demo").children(
            h.span.children(model.mode === "email" ? "Just looking?" : "No key yet?"),
            h.a.attr("href", "?mock=1").children("View demo data", Icon(h, { name: "arrowUpRight", size: 16 }))
          ),
          h.p.class("footnote").children("Sample data. Nothing here is real.")
        )
      )
    )
  }
})

export const SignIn = SignInNoDeps.pipe(Component.provide([SendEmailLink.layer, SubmitSecretKey.layer]))
