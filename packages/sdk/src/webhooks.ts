import { ZepayError } from "./error.ts"
import { parseJson, readAs } from "./fields.ts"
import type { Fields, Json, Read } from "./fields.ts"
import { readMismatch, readPayment, readPayout, readRefund, readSubscription, readUser } from "./models.ts"
import type { DeclineCode, Mismatch, Mode, Payment, Payout, Refund, Subscription, User } from "./models.ts"
import { setting, warn } from "./runtime.ts"

interface EventBase<Name extends string> {
  /** The same on every delivery of this event, so you can skip one you already handled. */
  readonly id: string
  readonly type: Name
  readonly createdAt: Date
}

interface About {
  /** Test payments reach the same endpoints as live ones, so check this before you ship anything. */
  readonly mode: Mode | undefined
  /** Your user, when your app made the checkout. Absent when the shopper came from a public payment page. */
  readonly user: User | undefined
}

export interface PaymentEvent<Name extends string> extends EventBase<Name>, About {
  /** The payment as it is now. */
  readonly payment: Payment
}

/** Why a payment failed. */
export interface PaymentFailure {
  readonly code: string
  readonly message: string
  readonly declineCode: DeclineCode | undefined
  readonly retryable: boolean
}

export interface PaymentFailedEvent extends PaymentEvent<"payment.failed"> {
  readonly error: PaymentFailure
}

export interface PaymentRefundedEvent extends PaymentEvent<"payment.refunded"> {
  readonly refund: Refund
}

export interface SubscriptionEvent<Name extends string> extends EventBase<Name>, About {
  readonly subscription: Subscription
}

export interface PayoutEvent<Name extends string> extends EventBase<Name> {
  readonly payout: Payout
}

export interface MismatchEvent extends EventBase<"reconciliation.mismatch_found"> {
  readonly mismatch: Mismatch
}

/** What each event carries, by name. */
export interface WebhookEvents {
  /** Money was taken. */
  readonly "payment.succeeded": PaymentEvent<"payment.succeeded">
  readonly "payment.failed": PaymentFailedEvent
  readonly "payment.canceled": PaymentEvent<"payment.canceled">
  readonly "payment.refunded": PaymentRefundedEvent
  /** A renewal that was declined at first went through on a later try. It is sent instead of `payment.succeeded`. */
  readonly "payment.recovered": PaymentEvent<"payment.recovered">
  readonly "payout.succeeded": PayoutEvent<"payout.succeeded">
  readonly "payout.failed": PayoutEvent<"payout.failed">
  readonly "subscription.created": SubscriptionEvent<"subscription.created">
  readonly "subscription.renewed": SubscriptionEvent<"subscription.renewed">
  /** A renewal was missed. Access continues until `subscription.graceEndsAt`. */
  readonly "subscription.past_due": SubscriptionEvent<"subscription.past_due">
  /** It will not renew. Access continues until `subscription.currentPeriodEnd`. */
  readonly "subscription.canceled": SubscriptionEvent<"subscription.canceled">
  /** Access is over. */
  readonly "subscription.ended": SubscriptionEvent<"subscription.ended">
  readonly "reconciliation.mismatch_found": MismatchEvent
}

export type WebhookEventName = keyof WebhookEvents

/** Plain or async. Answering late is fine; throwing makes Zepay send the event again. */
type Handle<Event> = ((event: Event) => void) | ((event: Event) => Promise<void>)

export type WebhookHandlers = {
  readonly [Name in WebhookEventName]?: Handle<WebhookEvents[Name]>
}

export interface WebhookOptions {
  /** The endpoint's signing secret (`whsec_…`). ZEPAY_WEBHOOK_SECRET is used otherwise. */
  readonly secret?: string | undefined
  /** Hears about every delivery that was refused or failed. Failures are printed as process warnings otherwise. */
  readonly onError?: ((error: ZepayError) => void) | undefined
}

export type WebhookHandler = (request: Request) => Promise<Response>

const toleranceSeconds = 300

const baseOf = <Name extends string>(type: Name, fields: Fields): EventBase<Name> => ({
  id: fields.text("id"),
  type,
  createdAt: fields.date("created")
})

const modeOf = (mode: string | undefined): Mode | undefined => (mode === "test" || mode === "live" ? mode : undefined)

const aboutOf = (fields: Fields): About => {
  const user = fields.maybeChild("user")
  return { mode: modeOf(fields.maybeText("mode")), user: user === undefined ? undefined : readUser(user) }
}

const paymentEvent = <Name extends string>(type: Name) => (fields: Fields): PaymentEvent<Name> => ({
  ...baseOf(type, fields),
  ...aboutOf(fields),
  payment: readPayment(fields.child("payment"))
})

const readPaymentFailure = (fields: Fields): PaymentFailure => ({
  code: fields.text("code"),
  message: fields.text("message"),
  declineCode: fields.maybeText("decline_code"),
  retryable: fields.flag("retryable")
})

const subscriptionEvent = <Name extends string>(type: Name) => (fields: Fields): SubscriptionEvent<Name> => ({
  ...baseOf(type, fields),
  ...aboutOf(fields),
  subscription: readSubscription(fields.child("data"))
})

const payoutEvent = <Name extends string>(type: Name) => (fields: Fields): PayoutEvent<Name> => ({
  ...baseOf(type, fields),
  payout: readPayout(fields.child("data"))
})

type Readers = { readonly [Name in WebhookEventName]: Read<WebhookEvents[Name]> }

const readers: Readers = {
  "payment.succeeded": paymentEvent("payment.succeeded"),
  "payment.failed": (fields) => ({
    ...paymentEvent("payment.failed")(fields),
    error: readPaymentFailure(fields.child("error"))
  }),
  "payment.canceled": paymentEvent("payment.canceled"),
  "payment.refunded": (fields) => ({
    ...paymentEvent("payment.refunded")(fields),
    refund: readRefund(fields.child("data").child("refund"))
  }),
  "payment.recovered": paymentEvent("payment.recovered"),
  "payout.succeeded": payoutEvent("payout.succeeded"),
  "payout.failed": payoutEvent("payout.failed"),
  "subscription.created": subscriptionEvent("subscription.created"),
  "subscription.renewed": subscriptionEvent("subscription.renewed"),
  "subscription.past_due": subscriptionEvent("subscription.past_due"),
  "subscription.canceled": subscriptionEvent("subscription.canceled"),
  "subscription.ended": subscriptionEvent("subscription.ended"),
  "reconciliation.mismatch_found": (fields) => ({
    ...baseOf("reconciliation.mismatch_found", fields),
    mismatch: readMismatch(fields.child("data"))
  })
}

export const eventNames: ReadonlySet<string> = new Set(Object.keys(readers))

const isEventName = (name: string): name is WebhookEventName => eventNames.has(name)

const bytesOf = (hex: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(hex.match(/../gu) ?? [], (pair) => Number.parseInt(pair, 16))

interface Signature {
  readonly timestamp: string
  readonly candidates: ReadonlyArray<string>
}

/** `t=1760000000,v1=…`, with one `v1` for each secret that is valid while a secret is rolled. */
const readSignature = (header: string): Signature => {
  const parts = header.split(",").map((part) => part.trim())
  const valuesOf = (prefix: string) =>
    parts.flatMap((part) => (part.startsWith(prefix) ? [part.slice(prefix.length)] : []))
  return { timestamp: valuesOf("t=")[0] ?? "", candidates: valuesOf("v1=") }
}

const isSigned = async (secret: string, signature: Signature, body: string): Promise<boolean> => {
  const text = new TextEncoder()
  const key = await crypto.subtle.importKey("raw", text.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"])
  const signed = text.encode(`${signature.timestamp}.${body}`)
  const matches = await Promise.all(
    signature.candidates.map((candidate) => crypto.subtle.verify("HMAC", key, bytesOf(candidate), signed))
  )
  return matches.includes(true)
}

const untrusted = (message: string): ZepayError => new ZepayError({ code: "webhook_signature_invalid", message })

const signatureProblem = async (secret: string, header: string | null, body: string): Promise<ZepayError | undefined> => {
  if (header === null) {
    return untrusted("This request has no zepay-signature header, so it did not come from Zepay.")
  }
  const signature = readSignature(header)
  if (!/^\d+$/u.test(signature.timestamp) || !(await isSigned(secret, signature, body))) {
    return untrusted(
      "The signature does not match. Check that ZEPAY_WEBHOOK_SECRET is this endpoint's secret, and that nothing changed the body before Zepay read it."
    )
  }
  return Math.abs(Date.now() / 1000 - Number(signature.timestamp)) > toleranceSeconds
    ? untrusted("This delivery was signed more than 5 minutes ago. Check this server's clock.")
    : undefined
}

const messageOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "message" in cause ? String(cause.message) : String(cause)

const stackOf = (cause: unknown): string =>
  typeof cause === "object" && cause !== null && "stack" in cause ? String(cause.stack) : ""

const run = async <Name extends WebhookEventName>(
  name: Name,
  handlers: WebhookHandlers,
  delivery: Json | undefined
): Promise<ZepayError | undefined> => {
  const handle: Handle<WebhookEvents[Name]> | undefined = handlers[name]
  if (handle === undefined) {
    return undefined
  }
  const event = readAs(delivery, readers[name])
  if (!event.ok) {
    return new ZepayError({
      code: "unexpected_response",
      message: `This ${name} event could not be read (${event.problems.join(", ")}). Update @zepay/sdk.`
    })
  }
  try {
    await handle(event.value)
    return undefined
  } catch (error) {
    return new ZepayError({
      code: "webhook_handler_failed",
      message: `Your ${name} handler failed: ${messageOf(error)}`,
      cause: error
    })
  }
}

const reply = (status: number, text: string): Response =>
  new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } })

const printFailure = (error: ZepayError): void => {
  if (error.code !== "webhook_signature_invalid") {
    warn(error.message, stackOf(error.cause))
  }
}

export const webhookHandler = (
  handlers: WebhookHandlers,
  options: WebhookOptions
): WebhookHandler => {
  const report = options.onError ?? printFailure
  const refuse = (error: ZepayError, status: number, text: string): Response => {
    report(error)
    return reply(status, text)
  }
  return async (request) => {
    if (request.method !== "POST") {
      return reply(405, "Zepay sends webhooks as POST.")
    }
    const secret = setting(options.secret, "ZEPAY_WEBHOOK_SECRET")
    if (secret === undefined) {
      const error = new ZepayError({
        code: "webhook_secret_missing",
        message: "There is no webhook secret. Set ZEPAY_WEBHOOK_SECRET, or pass { secret }. It is on the endpoint, in Developers in the console."
      })
      return refuse(error, 500, "This server has no webhook secret.")
    }
    if (request.bodyUsed) {
      const error = untrusted("The body was read before zepay.webhooks got the request. Pass the request untouched.")
      return refuse(error, 400, error.message)
    }
    const body = await request.text()
    const problem = await signatureProblem(secret, request.headers.get("zepay-signature"), body)
    if (problem !== undefined) {
      return refuse(problem, 401, problem.message)
    }
    const delivery = parseJson(body)
    const type = readAs(delivery, (fields) => fields.text("type"))
    if (!type.ok || !isEventName(type.value)) {
      return reply(200, "Nothing to do for this event.")
    }
    const failure = await run(type.value, handlers, delivery)
    return failure === undefined ? reply(200, "ok") : refuse(failure, 500, `The ${type.value} handler failed.`)
  }
}
