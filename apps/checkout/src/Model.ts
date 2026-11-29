import { MobileMoneyProvider, NextAction, PaymentIntent } from "@zepay/domain"
import { Option, Schema } from "effect"
import { CardState, emptyCard } from "./domain/Card.ts"
import type { Today } from "./domain/Card.ts"
import { CheckoutFailure } from "./domain/Failure.ts"
import { actionOf, phaseOf, phases } from "./domain/Intent.ts"
import { MethodKind } from "./Messages.ts"

export const TodaySchema = Schema.Struct({ year: Schema.Int, month: Schema.Int })

export const CheckoutModel = Schema.Struct({
  phase: Schema.Literals(phases),
  payment: Schema.Option(PaymentIntent),
  failure: Schema.Option(CheckoutFailure),
  action: Schema.Option(NextAction),
  method: MethodKind,
  card: CardState,
  provider: MobileMoneyProvider,
  phone: Schema.String,
  phoneProblem: Schema.Option(Schema.String),
  code: Schema.String,
  codeProblem: Schema.Option(Schema.String),
  attempts: Schema.Int,
  polling: Schema.Boolean,
  today: TodaySchema
})

export type CheckoutModel = typeof CheckoutModel.Type

export const emptyModel = (today: Today): CheckoutModel => ({
  phase: "loading",
  payment: Option.none(),
  failure: Option.none(),
  action: Option.none(),
  method: "card",
  card: emptyCard(),
  provider: "mtn",
  phone: "",
  phoneProblem: Option.none(),
  code: "",
  codeProblem: Option.none(),
  attempts: 0,
  polling: false,
  today
})

export const withIntent = (model: CheckoutModel, intent: PaymentIntent, poll: boolean): CheckoutModel => {
  const phase = phaseOf(intent)
  return {
    ...model,
    phase,
    payment: Option.some(intent),
    action: actionOf(intent),
    failure: Option.none(),
    polling: poll && phase === "awaiting"
  }
}
