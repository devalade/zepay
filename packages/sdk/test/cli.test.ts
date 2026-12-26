import { Schema } from "effect"
import { currencyCodes, formatMoney, makeMoney } from "@zepay/domain"
import { describe, expect, expectTypeOf, it } from "vitest"
import { checkConfig } from "../src/cli/check.ts"
import { init, pull, push } from "../src/cli/run.ts"
import type { Flags, World } from "../src/cli/run.ts"
import { moneyWords } from "../src/cli/words.ts"
import { defineConfig, env } from "../src/config.ts"
import type { PriceName, ProductName, SoldName, ZepayConfig } from "../src/config.ts"
import { Zepay } from "../src/public.ts"
import { at, id, json, key } from "./support.ts"

const Write = Schema.Struct({
  key: Schema.optionalKey(Schema.String),
  name: Schema.optionalKey(Schema.String),
  active: Schema.optionalKey(Schema.Boolean),
  interval: Schema.optionalKey(Schema.String),
  optimize: Schema.optionalKey(Schema.String),
  connector: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.String),
  currencyPrices: Schema.optionalKey(Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.String })))
})

const readWrite = Schema.decodeUnknownSync(Schema.fromJsonString(Write))

interface Price {
  readonly id: string
  readonly productId: string
  readonly interval: string | undefined
  readonly amounts: ReadonlyArray<{ readonly currency: string; readonly amount: string }>
  key: string | undefined
  active: boolean
}

interface Product {
  readonly id: string
  key: string | undefined
  name: string
  active: boolean
}

const priceView = ({ amounts, ...price }: Price) => ({
  ...price,
  type: price.interval === undefined ? "one_time" : "recurring",
  mainCurrency: amounts[0]?.currency ?? "",
  currencyPrices: amounts.map((amount) => ({ priceId: price.id, amount })),
  createdAt: at
})

/** As much of Zepay as a push touches, kept in memory. */
const zepay = (mode: "test" | "live" = "test") => {
  const products: Array<Product> = []
  const prices: Array<Price> = []
  const accounts: Array<{ id: string; connector: string; status: string }> = []
  const writes: Array<string> = []
  let optimize = "approval"

  const addPrice = (productId: string, body: typeof Write.Type): Price => {
    for (const price of prices) {
      price.active = price.active && !(price.productId === productId && price.key !== undefined && price.key === body.key)
    }
    const price = { id: `price_${prices.length}`, productId, key: body.key, interval: body.interval, amounts: body.currencyPrices ?? [], active: true }
    prices.push(price)
    return price
  }

  const read = (path: string): Response => {
    switch (path) {
      case "/v1/merchant":
        return json({ id: id("mer"), name: "Boutique Awa", mode })
      case "/v1/connector_accounts":
        return json({ data: accounts, hasMore: false })
      case "/v1/routing":
        return json({ maxAttempts: 3, optimize })
      default:
        return json({
          data: products.map((product) => ({ ...product, prices: prices.flatMap((price) => (price.active && price.productId === product.id ? [priceView(price)] : [])) })),
          hasMore: false
        })
    }
  }

  const write = (path: string, body: typeof Write.Type): Response => {
    const [, , kind, target = "", inside] = path.split("/")
    if (kind === "routing") {
      optimize = body.optimize ?? optimize
      return json({ maxAttempts: 3, optimize })
    }
    if (kind === "connector_accounts") {
      if (target === "") {
        accounts.push({ id: body.id ?? "", connector: body.connector ?? "", status: "enabled" })
      }
      return json({ id: body.id ?? target })
    }
    if (inside === "prices") {
      return json(priceView(addPrice(target, body)), 201)
    }
    if (target === "") {
      const product = { id: `prod_${products.length}`, key: body.key, name: body.name ?? "", active: true }
      products.push(product)
      return json(product, 201)
    }
    for (const record of [...products, ...prices].filter((each) => each.id === target)) {
      record.key = body.key ?? record.key
      record.active = body.active ?? record.active
    }
    for (const product of products.filter((each) => each.id === target)) {
      product.name = body.name ?? product.name
    }
    return json({ id: target })
  }

  const answer = async (input: RequestInfo | URL, options?: RequestInit): Promise<Response> => {
    const request = new Request(input, options)
    const { pathname } = new URL(request.url)
    if (request.method === "GET") {
      return read(pathname)
    }
    writes.push(`${request.method} ${pathname}`)
    return write(pathname, readWrite(await request.text()))
  }

  return { products, prices, writes, addPrice, fetch: answer }
}

const flags: Flags = { live: false, yes: true, url: undefined, env: undefined }

const variables = new Map([
  ["ZEPAY_SECRET_KEY", key],
  ["FEDAPAY_SECRET_KEY", "sk_sandbox_1"],
  ["FEDAPAY_WEBHOOK_SECRET", "wh_1"]
])

const worldOf = (backend: ReturnType<typeof zepay>, config: ZepayConfig | undefined, more: Partial<World> = {}) => {
  const said: Array<string> = []
  const files = new Map<string, string>()
  const world: World = {
    say: (text) => {
      said.push(text)
    },
    ask: undefined,
    read: (variable) => variables.get(variable),
    load: () => Promise.resolve(config === undefined ? { _tag: "absent" } : { _tag: "loaded", value: config }),
    file: { present: undefined, fresh: "zepay.config.ts" },
    write: (name, text) => {
      files.set(name, text)
      return Promise.resolve()
    },
    accountId: () => id("ca"),
    paint: ({ mark, text }) => `${mark} ${text}`,
    fetch: backend.fetch,
    ...more
  }
  return { world, files, said: () => said.join("\n") }
}

const fedapay = { secretKey: env("FEDAPAY_SECRET_KEY"), webhookSecret: env("FEDAPAY_WEBHOOK_SECRET") }

const shop = defineConfig({
  providers: { fedapay },
  routing: "balanced",
  products: {
    pro: { name: "Pro", prices: { monthly: { every: "month", amounts: { XOF: 5000, EUR: 800 } }, once: { amounts: { XOF: 90_000 } } } },
    starter: { name: "Starter", prices: { once: { amounts: { XOF: 2000 } } } }
  }
})

describe("push", () => {
  it("makes what the file says, and has nothing to do the second time", async () => {
    const backend = zepay()
    const first = worldOf(backend, shop, { file: { present: "zepay.config.ts", fresh: "zepay.config.ts" } })
    expect(await push(first.world, flags)).toBe(true)
    expect(first.said()).toContain('import type config from "./zepay.config.ts"')
    expect(first.said()).toContain("+   pro.monthly: XOF 5,000 and EUR 8.00 each month")
    expect(first.said()).toContain(`https://zepay.zecreator.com/webhooks/fedapay/${id("ca")}`)
    expect(backend.products.map(({ key: name }) => name)).toEqual(["pro", "starter"])

    backend.writes.length = 0
    const second = worldOf(backend, shop)
    expect(await push(second.world, { ...flags, yes: false })).toBe(true)
    expect(second.said()).toContain("Zepay already matches the file.")
    expect(backend.writes).toEqual([`PATCH /v1/connector_accounts/${id("ca")}`])
  })

  it("replaces a changed price, stops what left the file, and leaves what the console made", async () => {
    const backend = zepay()
    backend.products.push({ id: "prod_console", key: undefined, name: "Made by hand", active: true })
    await push(worldOf(backend, shop).world, flags)
    const { world, said } = worldOf(backend, { products: { pro: { name: "Pro", prices: { monthly: { every: "month", amounts: { XOF: 6000 } } } } } })
    expect(await push(world, flags)).toBe(true)

    expect(said()).toContain("(it was XOF 5,000 and EUR 8.00 each month; subscribers keep that)")
    expect(backend.products.map(({ name, active }) => [name, active])).toEqual([
      ["Made by hand", true],
      ["Pro", true],
      ["Starter", false]
    ])
    expect(backend.prices.filter(({ active }) => active).map(({ key: name, amounts }) => [name, amounts])).toEqual([
      ["once", [{ currency: "XOF", amount: "2000" }]],
      ["monthly", [{ currency: "XOF", amount: "6000" }]]
    ])
  })

  it("changes nothing without a yes", async () => {
    const backend = zepay()
    const { world, said } = worldOf(backend, shop)
    expect(await push(world, { ...flags, yes: false })).toBe(false)
    expect(said()).toContain("Add --yes")
    expect(await push({ ...world, ask: () => Promise.resolve("") }, { ...flags, yes: false })).toBe(false)
    expect(backend.writes).toEqual([])
  })

  it("wants the key and --live to agree", async () => {
    const backend = zepay()
    const { world, said } = worldOf(backend, shop)
    expect(await push(world, { ...flags, live: true })).toBe(false)
    expect(said()).toContain("is a test key")
    const live = worldOf(backend, shop, { read: () => key.replace("sk_test_", "sk_live_") })
    expect(await push(live.world, flags)).toBe(false)
    expect(live.said()).toContain("Add --live")
    expect(backend.writes).toEqual([])
  })

  it("names the keys that are not set, with the address the provider needs first", async () => {
    const backend = zepay()
    const { world, said } = worldOf(backend, shop, { read: (name) => (name.startsWith("FEDAPAY") ? undefined : variables.get(name)) })
    expect(await push(world, flags)).toBe(false)
    expect(said()).toContain("FEDAPAY_WEBHOOK_SECRET")
    expect(said()).toContain(`/webhooks/fedapay/${id("ca")}`)
    expect(backend.writes).toEqual([])
  })

  it("keeps a provider with no sandbox out of test", async () => {
    const backend = zepay()
    const { world, said } = worldOf(backend, { providers: { payplus: { apiKey: env("PAYPLUS_API_KEY"), token: env("PAYPLUS_TOKEN") } } })
    expect(await push(world, flags)).toBe(true)
    expect(said()).toContain("has no sandbox")
    expect(backend.writes).toEqual([])
  })
})

describe("pull", () => {
  it("writes what is on sale, and names it so a push finds it again", async () => {
    const backend = zepay()
    backend.products.push({ id: "prod_a", key: undefined, name: "Robe été, taille M", active: true }, { id: "prod_b", key: undefined, name: "Old", active: false })
    backend.addPrice("prod_a", Write.make({ interval: "month", currencyPrices: [{ currency: "XOF", amount: "18500" }] }))
    backend.addPrice("prod_a", Write.make({ interval: "month", currencyPrices: [{ currency: "EUR", amount: "3000" }] }))
    const { world, files } = worldOf(backend, undefined)
    expect(await pull(world, flags)).toBe(true)

    const text = files.get("zepay.config.ts") ?? ""
    expect(text).toContain('"robe-ete-taille-m": {')
    expect(text).toContain('monthly: { every: "month", amounts: { XOF: 18500 } }')
    expect(text).toContain('"monthly-2": { every: "month", amounts: { EUR: 3000 } }')
    expect(text).not.toContain("Old")
    expect(backend.products[0]?.key).toBe("robe-ete-taille-m")
    expect(backend.prices.map(({ key: name }) => name)).toEqual(["monthly", "monthly-2"])
  })
})

describe("init", () => {
  it("makes a file with the providers that were named, and never over another", async () => {
    const { world, files, said } = worldOf(zepay(), undefined)
    expect(await init(world, ["FedaPay"])).toBe(true)
    expect(files.get("zepay.config.ts")).toContain('secretKey: env("FEDAPAY_SECRET_KEY")')
    expect(said()).toContain("FEDAPAY_WEBHOOK_SECRET=")
    expect(await init(world, ["fedpay"])).toBe(false)
    expect(await init({ ...world, file: { present: "zepay.config.ts", fresh: "zepay.config.ts" } }, [])).toBe(false)
    expect(files.size).toBe(1)
  })
})

describe("the names", () => {
  const named = new Zepay<typeof shop>({ secretKey: key })

  it("are the ones in the file, and nothing else", () => {
    expectTypeOf<SoldName<typeof shop>>().toEqualTypeOf<"pro" | "pro.monthly" | "pro.once" | "starter" | "starter.once" | `prod_${string}`>()
    expectTypeOf<ProductName<typeof shop>>().toEqualTypeOf<"pro" | "starter" | `prod_${string}`>()
    expectTypeOf<PriceName<typeof shop>>().toEqualTypeOf<"monthly" | "once" | `price_${string}`>()
    expectTypeOf(named.checkout).parameter(0).toHaveProperty("product").toEqualTypeOf<SoldName<typeof shop>>()
    expectTypeOf(named.access).returns.resolves.toHaveProperty("has").parameter(0).toEqualTypeOf<ProductName<typeof shop>>()
  })

  it("can be anything without a file, or when the file has no products", () => {
    const onlyRouting = defineConfig({ routing: "approval" })
    expectTypeOf<SoldName>().toEqualTypeOf<string>()
    expectTypeOf<ProductName>().toEqualTypeOf<string>()
    expectTypeOf<SoldName<typeof onlyRouting>>().toEqualTypeOf<string>()
  })
})

describe("the file", () => {
  it("says everything that is wrong in it, by its place", () => {
    const checked = checkConfig({
      providers: { fedapay: { secretKey: "sk_live_pasted" }, fedpay: {} },
      routing: "cheapest",
      products: { "Pro.Plan": { prices: { monthly: { every: "week", amounts: { XOF: 50.5, EUR: 5n } } } } },
      prodcuts: {}
    })
    const problems = checked.ok ? "" : checked.problems.join("\n")
    for (const place of [
      "prodcuts is not",
      'providers.fedapay.secretKey must be env("NAME")',
      "providers.fedapay.webhookSecret is missing",
      "providers.fedpay is not a provider",
      "routing must be",
      "products.Pro.Plan cannot be a name",
      "products.Pro.Plan.name is missing",
      "prices.monthly.every must be",
      "amounts.XOF must be a whole number",
      "amounts.EUR must be a whole number"
    ]) {
      expect(problems).toContain(place)
    }
    expect(checkConfig(undefined).ok).toBe(false)
    expect(checkConfig(shop)).toEqual({ ok: true, config: shop })
  })

  it("shows money the way Zepay does, in every currency", () => {
    for (const currency of currencyCodes) {
      expect(moneyWords({ currency, amount: 1_234_567 })).toBe(formatMoney(makeMoney(1_234_567n, currency)))
    }
  })
})
