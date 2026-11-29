import { threeDsToken } from "./dev.ts"
import { arrayField, isJsonObject, mapLimit, objectField, stringField } from "./http.ts"
import type { Client, JsonObject, Reply } from "./http.ts"
import type { CardToken, MethodPlan, PaymentPlan } from "./plan.ts"
import type { Observation, Observed } from "./summary.ts"
import { required } from "./util.ts"

interface AttemptView {
  readonly accountId: string
  readonly result: string
}

export interface PaymentRun {
  readonly observation: Observation
  readonly paymentId: string | undefined
  /** The account of the last attempt that did not fail, which owns the PSP reference. */
  readonly account: string | undefined
}

const attemptsOf = (body: JsonObject | undefined): ReadonlyArray<AttemptView> =>
  arrayField(body, "attempts").flatMap((attempt) => {
    if (!isJsonObject(attempt)) {
      return []
    }
    const accountId = stringField(attempt, "connectorAccountId")
    const result = stringField(attempt, "result")
    return accountId === undefined || result === undefined ? [] : [{ accountId, result }]
  })

const ownsReference = (attempt: AttemptView): boolean =>
  attempt.result === "pending" || attempt.result === "authorized" || attempt.result === "captured"

const observePayment = (plan: PaymentPlan, reply: Reply): PaymentRun => {
  if (reply.status >= 200 && reply.status < 300) {
    const state = stringField(reply.body, "state")
    const id = stringField(reply.body, "id")
    if (state !== undefined && id !== undefined) {
      const attempts = attemptsOf(reply.body)
      const observed: Observed = {
        _tag: "state",
        state,
        accounts: attempts.map((attempt) => attempt.accountId)
      }
      const owner = attempts.filter(ownsReference).at(-1)
      return { observation: { plan, observed }, paymentId: id, account: owner?.accountId }
    }
  }
  const code = stringField(objectField(reply.body, "error"), "code")
  if (code !== undefined) {
    return { observation: { plan, observed: { _tag: "error", code } }, paymentId: undefined, account: undefined }
  }
  const detail = `HTTP ${reply.status} ${reply.text.slice(0, 160)}`
  return {
    observation: { plan, observed: { _tag: "transport", detail } },
    paymentId: undefined,
    account: undefined
  }
}

const methodBody = (method: MethodPlan, tokens: ReadonlyMap<CardToken, string>): JsonObject => {
  switch (method._tag) {
    case "card": {
      const token = method.token === "three_ds" ? threeDsToken : tokens.get(method.token)
      return { _tag: "card", token: required(token, `a token for ${method.token}`) }
    }
    case "mobile_money":
      return {
        _tag: "mobile_money",
        provider: method.provider,
        phoneNumber: method.phoneNumber
      }
    case "bank_transfer":
      return { _tag: "bank_transfer" }
    case "wallet_redirect":
      return { _tag: "wallet_redirect", provider: method.provider }
    default: {
      const unreachable: never = method
      return unreachable
    }
  }
}

const paymentBody = (
  plan: PaymentPlan,
  tokens: ReadonlyMap<CardToken, string>,
  slug: string
): JsonObject => ({
  amount: { currency: plan.amount.currency, amount: plan.amount.amount },
  paymentMethod: methodBody(plan.method, tokens),
  captureMode: plan.captureMode,
  confirm: true,
  description: `seed ${plan.scenario} #${plan.index}`,
  metadata: { seed: slug, scenario: plan.scenario }
})

export const runPayments = async (
  client: Client,
  payments: ReadonlyArray<PaymentPlan>,
  tokens: ReadonlyMap<CardToken, string>,
  slug: string,
  concurrency: number
): Promise<ReadonlyArray<PaymentRun>> =>
  mapLimit(payments, concurrency, (payment) =>
    client
      .post("/v1/payments", paymentBody(payment, tokens, slug), `seed-${slug}-p-${payment.index}`)
      .then((reply) => observePayment(payment, reply))
  )
