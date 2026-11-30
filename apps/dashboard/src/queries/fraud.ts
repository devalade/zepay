import { FraudRules } from "@zepay/domain"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { FraudTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class GetFraudRules extends Query.Service<GetFraudRules>()("dashboard/GetFraudRules", {
  success: FraudRules,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [FraudTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return () => zepay.fraud.get()
    })
  )
}
