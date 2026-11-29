import { HealthResponse } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class GetHealth extends Query.Service<GetHealth>()("dashboard/GetHealth", {
  success: HealthResponse,
  error: ZepayFailure,
  staleTime: "15 seconds"
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return () => zepay.system.health()
    })
  )
}
