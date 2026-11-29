import { ApiError, RequestFailed, makeZepayClient } from "@zepay/sdk"
import type { ZepayClient, ZepayClientOptions } from "@zepay/sdk"
import { Context, Effect, Layer, Schema } from "effect"

// The one place the console reads data. Queries and Commands capture this
// service, so a page never names the SDK and a test swaps the transport by
// swapping this Layer.
export class Zepay extends Context.Service<Zepay, ZepayClient>()("@zepay/dashboard/Zepay") {}

export const ZepayFailure = Schema.Union([ApiError, RequestFailed])

export type ZepayFailure = typeof ZepayFailure.Type

export const layerHttp = (options: ZepayClientOptions): Layer.Layer<Zepay> =>
  Layer.effect(
    Zepay,
    makeZepayClient(options).pipe(Effect.map((client) => Zepay.of(client)))
  )
