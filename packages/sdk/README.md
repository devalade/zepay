# Zepay for JavaScript

Take payments from your own app, and know who paid.

```sh
npm install @zepay/sdk
```

It runs on your server: Node 20.3+, Bun, Deno and Cloudflare Workers. It needs no other package.

## Your first sale

Copy your test key from the console into `.env`:

```sh
ZEPAY_SECRET_KEY=sk_test_…
```

Say what you sell in a file, and push it:

```sh
npx zepay init
npx zepay push
```

Then sell it:

```ts
import { Zepay } from "@zepay/sdk"
import type config from "./zepay.config.ts"

const zepay = new Zepay<typeof config>()

const { url } = await zepay.checkout({
  product: "pro.monthly",
  user: { id: "user_123", email: "awa@boutique.example" },
  returnTo: "https://shop.example/thanks"
})
```

Send your user to `url`. The link works for a day. `user.id` is your own ID for them; there is no
customer to create first.

A `sk_test_` key makes test payments and a `sk_live_` key makes real ones. Nothing else changes.
`zepay.mode` says which one you have.

`product` is a name from your file, or the ID of a product you made in the console. With
`<typeof config>` your editor completes the names, in `checkout` and in `access.has`, and a name that
is not in the file is an error before you run anything. It imports a type only, so nothing from the file
reaches your app. Write the file's name in full, with its ending. In plain JavaScript, leave that import
and `<typeof config>` out.

On Cloudflare Workers, pass the key: `new Zepay({ secretKey: env.ZEPAY_SECRET_KEY })`.

## Your products and providers, in a file

`zepay.config.ts` lives with your code (`init` names it `.mts` when your project is not an ES module), so test and live sell the same things and a change is a
review away.

```ts
import { defineConfig, env } from "@zepay/sdk"

export default defineConfig({
  providers: {
    fedapay: {
      secretKey: env("FEDAPAY_SECRET_KEY"),
      webhookSecret: env("FEDAPAY_WEBHOOK_SECRET")
    }
  },
  routing: "approval",
  products: {
    pro: {
      name: "Pro",
      prices: {
        monthly: { every: "month", amounts: { XOF: 5000, EUR: 800 } },
        lifetime: { amounts: { XOF: 90000 } }
      }
    }
  }
})
```

```sh
npx zepay push                              # test
npx zepay push --live --env .env.production # live, with your sk_live_ key
```

Push compares the file with what Zepay has, shows what will change and asks before it does it. In a
script, add `--yes`. If it stops halfway, run it again.

- **Products.** A name such as `pro.monthly` works in test and in live, where the IDs differ. A changed
  amount makes a new price; people who subscribed keep the one they agreed to. What you take out of the
  file stops being sold, and nothing is deleted. Products you made in the console are left alone.
- **Providers.** The file holds the names of your keys, never the keys. They are checked with the
  provider before they are saved. When a key is missing, push tells you which one, and the webhook
  address to add in your provider's dashboard. In test you use their sandbox keys, so a test never moves
  real money. A provider with no sandbox is connected in live only.
- **Routing.** You list the providers; Zepay chooses one for each payment. `"approval"` looks for the
  best chance that it goes through. `"balanced"` weighs the fee too.

Already selling? `npx zepay pull` writes the file from what you have. The file needs Node 22.18 or
newer, or the name `zepay.config.mjs`.

## Who has access

```ts
const access = await zepay.access("user_123")

if (access.has("pro")) {
  // let them in
}
```

A purchase gives access until it is fully refunded. A subscription gives access until the end of the
period paid for, and for the days after a missed renewal in which it can still be paid. You do not
have to store anything to know this.

## Webhooks

Use them for work that happens once, like shipping an order. Add an endpoint in Developers, then set
its secret:

```sh
export ZEPAY_WEBHOOK_SECRET=whsec_…
```

`zepay.webhooks` takes a web `Request` and gives a `Response`.

**Next.js**, in `app/api/zepay/route.ts`:

```ts
export const POST = zepay.webhooks({
  "payment.succeeded": async ({ id, payment, user, mode }) => {
    if (mode === "live") await ship(payment.productId, user?.id)
  },
  "subscription.ended": async ({ user }) => {
    await sayGoodbye(user?.email)
  }
})
```

**Hono**:

```ts
const handle = zepay.webhooks({ /* … */ })
app.post("/webhooks/zepay", (c) => handle(c.req.raw))
```

**Node**, without a framework:

```ts
import { createServer } from "node:http"
import { text } from "node:stream/consumers"

const handle = zepay.webhooks({ /* … */ })

createServer(async (req, res) => {
  const signature = String(req.headers["zepay-signature"])
  const response = await handle(
    new Request("http://localhost/webhooks/zepay", {
      method: "POST",
      headers: { "zepay-signature": signature },
      body: await text(req)
    })
  )
  res.writeHead(response.status).end(await response.text())
}).listen(3000)
```

In Express, put `express.text({ type: "*/*" })` on the route and pass `req.body` as the body.

Good to know:

- Your editor lists every event name and types what each one carries.
- A wrong signature, or one older than 5 minutes, gets a 401. Your handler is not called.
- If your handler throws, Zepay gets a 500 and sends the event again. The `id` stays the same, so keep
  it if doing the work twice would hurt.
- Test payments reach the same endpoint as real ones. Check `mode`.
- `user` is there when your app made the checkout. It is `undefined` when someone paid on your public
  payment page.
- `payment.succeeded` is sent each time money is taken, so a payment you capture in parts sends it
  more than once. A renewal that went through on a later try sends `payment.recovered` instead.
- When you roll the secret, the old one still works for 24 hours.

## Everything else

```ts
// One page, or all of them
const { data, nextCursor } = await zepay.payments.list({ state: "succeeded", limit: 50 })
for await (const payment of zepay.payments.list()) { /* … */ }

await zepay.payments.get("pay_…")
await zepay.payments.refund("pay_…")                  // all of it
await zepay.payments.refund("pay_…", { amount: 500 }) // a part

await zepay.products.list()
await zepay.products.create({
  name: "Ledger",
  price: { amount: 5000, currency: "XOF", interval: "month" }
})
await zepay.products.addPrice("prod_…", { amount: 50000, currency: "XOF", interval: "year" })

await zepay.subscriptions.list({ state: "active" })
await zepay.subscriptions.get("sub_…")
await zepay.subscriptions.cancel("sub_…") // keeps access until the period ends

await zepay.payouts.create({
  amount: 2500,
  currency: "XOF",
  recipient: { phoneNumber: "+2290100000000", network: "mtn", country: "BJ" }
})
await zepay.payouts.get("po_…")
```

Amounts are whole numbers of the currency's smallest unit: `1050` is EUR 10.50, and `1050` is
XOF 1,050. Dates are `Date` objects.

## Errors

Every failure is a `ZepayError`. Look at `code`; your editor lists them all.

```ts
import { isZepayError } from "@zepay/sdk"

try {
  await zepay.payments.refund("pay_…")
} catch (error) {
  if (isZepayError(error) && error.code === "payment_not_found") {
    // …
  }
  throw error
}
```

| | |
|---|---|
| `code` | What happened, as a name that does not change |
| `message` | What happened and what to do |
| `status` | The HTTP status, if Zepay answered |
| `traceId` | Give this to support |
| `docUrl` | A page about this error |
| `declineCode` | Why the bank refused, for `payment_declined` |
| `retryable` | Whether trying again later may work |

A missing or wrong key is reported by your first call, not by `new Zepay()`, so a build without
secrets still works.

## Trying again

A lost connection, a 429 and a 5xx are tried twice more, with a growing wait or the one Zepay asks
for. Each try carries the same idempotency key, so nobody pays or is refunded twice. Making a product
or a price is only tried again after a 429, because Zepay would make a second one.

To be safe when your own process restarts too, name the action yourself:

```ts
await zepay.payments.refund("pay_…", {}, { idempotencyKey: `refund-${order.id}` })
```

The last argument of every call also takes `timeout`, in milliseconds for each try, and `signal`.

```ts
await zepay.access("user_123", { timeout: 2000, signal: request.signal })
```

## Testing

With a `sk_test_` key you can pay with the built-in simulator, which takes no real money. An amount
that ends in `0002` is declined.

In your own tests, give Zepay a `fetch` that answers what you want:

```ts
const zepay = new Zepay({
  secretKey: "sk_test_" + "1", // any value with this start
  fetch: async () => Response.json({ userId: "user_123", products: [] })
})
```

## With Effect

`@zepay/sdk/effect` has the whole API as [Effect](https://effect.website) programs with typed errors.
Install `effect` beside it.

```ts
import { Effect } from "effect"
import { makeZepayClient } from "@zepay/sdk/effect"
import type config from "./zepay.config.ts"

const sell = Effect.gen(function* () {
  const zepay = yield* makeZepayClient<typeof config>({
    baseUrl: "https://zepay.zecreator.com",
    apiKey: "sk_test_…" // read it from your own Config
  })
  const { url } = yield* zepay.checkouts.create({ productId: "pro.monthly", user: { id: "user_123" } })
  const access = yield* zepay.access.get("user_123")
  return { url, isPro: access.has("pro") }
})
```

Your editor completes the names here too. As a service:

```ts
class Zepay extends Context.Service<Zepay, ZepayClient<typeof config>>()("app/Zepay") {}
```
