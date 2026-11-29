import { createHmac } from "node:crypto"
import { simulatorWebhookSecret } from "./dev.ts"
import { mapLimit, stringField } from "./http.ts"
import type { Client } from "./http.ts"
import type { PaymentRun } from "./payments.ts"
import type { FollowupStep, PaymentPlan } from "./plan.ts"
import type { FollowupResult } from "./summary.ts"
import { sleep } from "./util.ts"

const webhookEventJson = (paymentId: string, amount: PaymentPlan["amount"], slug: string): string =>
  JSON.stringify({
    _tag: "payment",
    eventId: `seed-${slug}-3ds-${paymentId}`,
    occurredAt: new Date().toISOString(),
    rawType: "payment.authorized",
    reference: `sim_${paymentId}`,
    status: { _tag: "authorized", amount, rawStatus: "authorized" }
  })

// The inbound route answers 202 and the queue consumer applies the event on its
// next batch, which can be five seconds away: poll long enough to see that.
const waitForState = async (client: Client, paymentId: string): Promise<string | undefined> => {
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const reply = await client.get(`/v1/payments/${paymentId}`)
    const state = stringField(reply.body, "state")
    if (state !== undefined && state !== "requires_action" && state !== "processing") {
      return state
    }
    await sleep(250)
  }
  return undefined
}

const advanceChallenge = async (
  client: Client,
  slug: string,
  step: Extract<FollowupStep, { readonly _tag: "advance" }>,
  runs: ReadonlyMap<number, PaymentRun>,
  plan: PaymentPlan
): Promise<FollowupResult> => {
  const run = runs.get(step.index)
  const paymentId = run?.paymentId
  if (paymentId === undefined) {
    return { step, ok: false, detail: "the payment was never created" }
  }
  if (run?.observation.observed._tag !== "state") {
    return { step, ok: false, detail: "the payment did not reach requires_action" }
  }
  const accountId = run.account
  if (accountId === undefined) {
    return { step, ok: false, detail: "no attempt holds a PSP reference for the payment" }
  }
  const body = webhookEventJson(paymentId, plan.amount, slug)
  const signature = createHmac("sha256", simulatorWebhookSecret).update(body).digest("hex")
  const reply = await client.postRaw(`/webhooks/simulator/${accountId}`, body, {
    "x-simulator-signature": signature
  })
  if (reply.status !== 202) {
    return { step, ok: false, detail: `inbound webhook answered ${reply.status}` }
  }
  const state = await waitForState(client, paymentId)
  return state === undefined
    ? { step, ok: false, detail: "the challenge never settled" }
    : { step, ok: true, detail: `settled at ${state}` }
}

const shareAmount = (plan: PaymentPlan, sharePct: number): string => {
  const total = BigInt(plan.amount.amount)
  const amount = (total * BigInt(sharePct)) / 100n
  return (amount > 0n ? amount : 1n).toString()
}

const capturePayment = async (
  client: Client,
  slug: string,
  step: Extract<FollowupStep, { readonly _tag: "capture" }>,
  plan: PaymentPlan,
  runs: ReadonlyMap<number, PaymentRun>
): Promise<FollowupResult> => {
  const paymentId = runs.get(step.index)?.paymentId
  if (paymentId === undefined) {
    return { step, ok: false, detail: "the payment was never created" }
  }
  const reply = await client.post(
    `/v1/payments/${paymentId}/capture`,
    { amount: { currency: plan.amount.currency, amount: shareAmount(plan, step.sharePct) } },
    `seed-${slug}-p-${step.index}-capture`
  )
  return reply.status === 200
    ? { step, ok: true, detail: `captured ${step.sharePct}%` }
    : { step, ok: false, detail: `capture answered ${reply.status}: ${reply.text.slice(0, 120)}` }
}

const cancelPayment = async (
  client: Client,
  slug: string,
  step: Extract<FollowupStep, { readonly _tag: "cancel" }>,
  runs: ReadonlyMap<number, PaymentRun>
): Promise<FollowupResult> => {
  const paymentId = runs.get(step.index)?.paymentId
  if (paymentId === undefined) {
    return { step, ok: false, detail: "the payment was never created" }
  }
  const reply = await client.post(
    `/v1/payments/${paymentId}/cancel`,
    { reason: "seed abandoned hold" },
    `seed-${slug}-p-${step.index}-cancel`
  )
  return reply.status === 200
    ? { step, ok: true, detail: "hold voided" }
    : { step, ok: false, detail: `cancel answered ${reply.status}: ${reply.text.slice(0, 120)}` }
}

const refundPayment = async (
  client: Client,
  slug: string,
  step: Extract<FollowupStep, { readonly _tag: "refund" }>,
  plan: PaymentPlan,
  runs: ReadonlyMap<number, PaymentRun>
): Promise<FollowupResult> => {
  const paymentId = runs.get(step.index)?.paymentId
  if (paymentId === undefined) {
    return { step, ok: false, detail: "the payment was never created" }
  }
  const reply = await client.post(
    "/v1/refunds",
    {
      paymentId,
      amount: { currency: plan.amount.currency, amount: shareAmount(plan, step.sharePct) },
      reason: step.reason
    },
    `seed-${slug}-p-${step.index}-refund`
  )
  return reply.status === 201
    ? { step, ok: true, detail: `refunded ${step.sharePct}%` }
    : { step, ok: false, detail: `refund answered ${reply.status}: ${reply.text.slice(0, 120)}` }
}

const rank = (step: FollowupStep): number => {
  switch (step._tag) {
    case "advance":
      return 0
    case "capture":
      return 1
    case "cancel":
      return 2
    case "refund":
      return 3
    default: {
      const unreachable: never = step
      return unreachable
    }
  }
}

export const runFollowups = async (
  client: Client,
  followups: ReadonlyArray<FollowupStep>,
  plans: ReadonlyMap<number, PaymentPlan>,
  runs: ReadonlyMap<number, PaymentRun>,
  slug: string,
  concurrency: number
): Promise<ReadonlyArray<FollowupResult>> => {
  const execute = (step: FollowupStep): Promise<FollowupResult> => {
    const plan = plans.get(step.index)
    if (plan === undefined) {
      return Promise.resolve({ step, ok: false, detail: "the plan has no payment at that index" })
    }
    switch (step._tag) {
      case "advance":
        return advanceChallenge(client, slug, step, runs, plan)
      case "capture":
        return capturePayment(client, slug, step, plan, runs)
      case "cancel":
        return cancelPayment(client, slug, step, runs)
      case "refund":
        return refundPayment(client, slug, step, plan, runs)
      default: {
        const unreachable: never = step
        return Promise.resolve(unreachable)
      }
    }
  }
  const ordered = [...followups].toSorted((left, right) => rank(left) - rank(right))
  const results: Array<FollowupResult> = []
  for (const kind of ["advance", "capture", "cancel", "refund"]) {
    const bucket = ordered.filter((step) => step._tag === kind)
    if (bucket.length > 0) {
      results.push(...(await mapLimit(bucket, concurrency, execute)))
    }
  }
  return results
}
