import { ConnectorAccountPage } from "@zepay/api-spec"
import { Query } from "@effect/ui"
import { Effect } from "effect"
import { ConnectorsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"

export class ListConnectors extends Query.Service<ListConnectors>()("dashboard/ListConnectors", {
  success: ConnectorAccountPage,
  error: ZepayFailure,
  staleTime: "10 seconds",
  tags: [ConnectorsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return () => zepay.connectorAccounts.list()
    })
  )
}
