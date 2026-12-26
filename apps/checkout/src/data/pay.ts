import type { CheckoutSessionView, CheckoutSummary } from "@zepay/api-spec"
import type { CheckoutSessionId, CurrencyCode, MobileMoneyProvider, PaymentIntent, PaymentMethod } from "@zepay/domain"
import { mobileMoneyProviderFor } from "@zepay/domain"
import type { ZepayFailure } from "@zepay/sdk/effect"
import { Result } from "effect"
import { useEffect, useState } from "react"
import type { CardPayload } from "#domain/card.ts"
import { actionOf, checkEvery, checksInARow, endedUncharged, isWebAddress, progressOf } from "#domain/payment.ts"
import type { Answer, Gateway } from "./gateway.ts"

/** What the shopper chose to pay with, checked and complete. */
export type Chosen =
  | { readonly way: "card"; readonly card: CardPayload }
  | { readonly way: "mobile_money"; readonly network: MobileMoneyProvider; readonly phoneNumber: string }
  | { readonly way: "bank_transfer" }
  | { readonly way: "preset"; readonly method: PaymentMethod }

export type Stage =
  | {
      readonly at: "form"
      readonly failure?: ZepayFailure
      /** The payment that just failed, which took no money. */
      readonly refused?: PaymentIntent
    }
  | { readonly at: "sending" }
  | { readonly at: "waiting"; readonly payment: PaymentIntent; readonly checks: number; readonly failure?: ZepayFailure }
  | { readonly at: "paid"; readonly payment: PaymentIntent; readonly summary?: CheckoutSummary }
  | { readonly at: "closed"; readonly payment: PaymentIntent; readonly failure?: ZepayFailure }

export const freshForm: Stage = { at: "form" }

/** Where a payment stands, after `checks` automatic reads. */
export const stageOf = (payment: PaymentIntent, checks: number, summary?: CheckoutSummary): Stage => {
  switch (progressOf(payment)) {
    case "unpaid":
      return freshForm
    case "waiting":
      return { at: "waiting", payment, checks }
    case "paid":
      return { at: "paid", payment, ...(summary === undefined ? undefined : { summary }) }
    case "closed":
      return { at: "closed", payment }
  }
}

/** What the page shows once it has read the payment again. A failed read stops the automatic ones. */
const afterRead =
  (view: Result.Result<CheckoutSessionView, ZepayFailure>, checks: number) =>
  (current: Stage): Stage => {
    if (Result.isSuccess(view)) {
      return stageOf(view.success.payment, checks, view.success.summary)
    }
    return current.at === "waiting" ? { ...current, checks: checksInARow, failure: view.failure } : current
  }

const methodFor = async (gateway: Gateway, session: CheckoutSessionId, currency: CurrencyCode, chosen: Chosen): Answer<PaymentMethod> => {
  switch (chosen.way) {
    case "card":
      return Result.map(await gateway.keepCard(session, chosen.card), ({ id }): PaymentMethod => ({ _tag: "card", token: id }))
    case "mobile_money":
      return Result.succeed({ _tag: "mobile_money", provider: mobileMoneyProviderFor(currency, chosen.network), phoneNumber: chosen.phoneNumber })
    case "bank_transfer":
      return Result.succeed({ _tag: "bank_transfer" })
    case "preset":
      return Result.succeed(chosen.method)
  }
}

export interface PayOptions {
  readonly gateway: Gateway
  readonly start: Stage
  /** The open session, when there is one already. */
  readonly session: CheckoutSessionId | undefined
  readonly currency: CurrencyCode
  /** The payment ended without taking money, so the next press of Pay may start another one. */
  readonly restart?: () => void
}

/** Pays one session: sends the method, then follows the payment to its end. */
export const usePay = ({ gateway, start, session, currency, restart }: PayOptions) => {
  const [stage, setStage] = useState(start)

  const read = async (id: CheckoutSessionId) => {
    const view = await gateway.session(id)
    setStage(afterRead(view, 0))
  }

  // Only the payment itself says whether another try is safe.
  const recover = async (id: CheckoutSessionId, failure: ZepayFailure) => {
    const view = await gateway.session(id)
    if (Result.isFailure(view)) {
      setStage({ at: "form", failure })
      return
    }
    const { payment, summary } = view.success
    if (endedUncharged(payment) && restart !== undefined) {
      restart()
      setStage({ at: "form", failure, refused: payment })
      return
    }
    if (progressOf(payment) === "closed") {
      setStage({ at: "closed", payment, failure })
      return
    }
    setStage(progressOf(payment) === "unpaid" ? { at: "form", failure } : stageOf(payment, 0, summary))
  }

  const settle = async (id: CheckoutSessionId, payment: PaymentIntent) => {
    if (endedUncharged(payment) && restart !== undefined) {
      restart()
      setStage({ at: "form", refused: payment })
      return
    }
    setStage(stageOf(payment, 0))
    const action = actionOf(payment)
    if (progressOf(payment) === "waiting" && action?._tag === "redirect_to_url" && isWebAddress(action.url)) {
      gateway.go(action.url)
    }
    if (progressOf(payment) === "paid") {
      // The receipt, the next renewal and the way back come with the full record. Paid stays paid.
      const view = await gateway.session(id)
      if (Result.isSuccess(view)) {
        setStage({ at: "paid", payment, summary: view.success.summary })
      }
    }
  }

  const pay = async (chosen: Chosen, open: () => Answer<CheckoutSessionId>) => {
    setStage({ at: "sending" })
    const opened = await open()
    if (Result.isFailure(opened)) {
      setStage({ at: "form", failure: opened.failure })
      return
    }
    const id = opened.success
    const method = await methodFor(gateway, id, currency, chosen)
    if (Result.isFailure(method)) {
      setStage({ at: "form", failure: method.failure })
      return
    }
    const confirmed = await gateway.confirm(id, method.success)
    await (Result.isSuccess(confirmed) ? settle(id, confirmed.success) : recover(id, confirmed.failure))
  }

  const checks = stage.at === "waiting" ? stage.checks : checksInARow
  useEffect(() => {
    if (session === undefined || checks >= checksInARow) {
      return undefined
    }
    let left = false
    const timer = setTimeout(() => {
      void gateway.session(session).then((view) => {
        if (!left) {
          setStage(afterRead(view, checks + 1))
        }
      })
    }, checkEvery)
    return () => {
      left = true
      clearTimeout(timer)
    }
  }, [checks, gateway, session])

  const check = () => {
    if (session === undefined) {
      return
    }
    if (stage.at === "waiting") {
      setStage({ at: "waiting", payment: stage.payment, checks: 0 })
    }
    void read(session)
  }

  return { stage, setStage, pay, check }
}
