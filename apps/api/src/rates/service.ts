import { Context, Effect, Layer } from "effect"
import type { RatesUnavailable } from "@zepay/domain"
import type { RateSnapshot } from "@zepay/core"
import { Bindings } from "../env.ts"
import { readRates } from "./store.ts"
import { now } from "../time.ts"

export class RatesService extends Context.Service<
  RatesService,
  {
    readonly snapshot: () => Effect.Effect<RateSnapshot, RatesUnavailable>
  }
>()("zepay/api/RatesService") {}

export const RatesLive = Layer.effect(
  RatesService,
  Effect.map(Bindings, (env) =>
    RatesService.of({
      snapshot: () => Effect.flatMap(now, (at) => readRates(env, at))
    })
  )
)
