import { Effect } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type { TokenCreateResponse } from "@zepay/api-spec"
import { IdGenerator } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { run } from "../http/payments.ts"
import { nowIso } from "../time.ts"
import { parseCard } from "./card.ts"
import { tokenizeCard } from "./client.ts"

// The card is parsed, sealed and handed over inside this handler. Only the token
// leaves, and no branch of the error path carries a number or a CVC.
export const TokensLive = HttpApiBuilder.group(ZepayApi, "tokens", (handlers) =>
  handlers.handle("create", ({ payload }) =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const merchantId = yield* CurrentMerchant
        const ids = yield* IdGenerator
        const createdAt = yield* nowIso
        const card = yield* parseCard(payload.card, createdAt)
        const token = yield* ids.tokenId()
        yield* tokenizeCard(env, {
          token,
          merchantId,
          card,
          createdAt,
          saveForOffSession: true
        })
        return { id: token } satisfies TokenCreateResponse
      })
    )
  )
)
