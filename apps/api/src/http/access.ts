import { Effect, Schema } from "effect"
import { HttpApiBuilder } from "effect/http-api"
import { CurrentKeyMode, CurrentMerchant, ZepayApi } from "@zepay/api-spec"
import type { Access, AccessProduct } from "@zepay/api-spec"
import { ProductId, Timestamp } from "@zepay/domain"
import { accessRows } from "../db/access.ts"
import type { AccessRow } from "../db/access.ts"
import { Bindings } from "../env.ts"
import { nowIso } from "../time.ts"
import { run } from "./payments.ts"

const decodeProductId = Schema.decodeUnknownSync(ProductId)
const decodeTimestamp = Schema.decodeUnknownSync(Timestamp)

const entryOf = (row: AccessRow): AccessProduct => {
  const entry = {
    productId: decodeProductId(row.product_id),
    ...(row.key === null ? undefined : { key: row.key }),
    name: row.name,
    kind: row.kind,
    since: decodeTimestamp(row.since)
  }
  return row.until === null ? entry : { ...entry, until: decodeTimestamp(row.until) }
}

// A purchase does not end, so it outranks a subscription; of two subscriptions
// the one that runs longer counts. Rows arrive oldest first.
const outranks = (row: AccessRow, held: AccessRow): boolean =>
  held.until !== null && (row.until === null || row.until > held.until)

const onePerProduct = (rows: ReadonlyArray<AccessRow>): ReadonlyArray<AccessProduct> => {
  const products = new Map<string, AccessRow>()
  for (const row of rows) {
    const held = products.get(row.product_id)
    if (held === undefined || outranks(row, held)) {
      products.set(row.product_id, row)
    }
  }
  return Array.from(products.values(), entryOf)
}

export const AccessLive = HttpApiBuilder.group(ZepayApi, "access", (handlers) =>
  handlers.handle("get", ({ params }) =>
    run(
      Effect.gen(function* () {
        const env = yield* Bindings
        const merchantId = yield* CurrentMerchant
        const keyMode = yield* CurrentKeyMode
        const userId = params.userId.trim()
        const rows = yield* accessRows(env.DB, { merchantId, userId, keyMode, at: yield* nowIso })
        return { userId, products: onePerProduct(rows) } satisfies Access
      })
    )
  )
)
