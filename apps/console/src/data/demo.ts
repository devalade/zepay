import { Effect } from "effect"
import { layerMock, layerMockNew } from "./Mock.ts"
import type { Session } from "./session.ts"
import { Zepay } from "./Zepay.ts"

const openDemo = Effect.gen(function* () {
  const client = yield* Zepay
  const session: Session = { client, merchant: yield* client.merchant.get(), demo: true, keyHint: undefined }
  return session
}).pipe(Effect.orDie)

export const demoSession: Effect.Effect<Session> = openDemo.pipe(Effect.provide(layerMock))

/** The demo as a seller who just signed up: `?mock=new`. */
export const newDemoSession: Effect.Effect<Session> = openDemo.pipe(Effect.provide(layerMockNew))
