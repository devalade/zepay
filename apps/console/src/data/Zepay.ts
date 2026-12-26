import { makeZepayClient } from "@zepay/sdk/effect"
import type { ZepayClient, ZepayClientOptions } from "@zepay/sdk/effect"
import { Context, Effect, Layer } from "effect"

/** The one client the console reads and writes through: the API, or the demo. */
export class Zepay extends Context.Service<Zepay, ZepayClient>()("@zepay/console/Zepay") {}

export const layerHttp = (options: ZepayClientOptions): Layer.Layer<Zepay> =>
  Layer.effect(Zepay, makeZepayClient(options).pipe(Effect.map((client) => Zepay.of(client))))
