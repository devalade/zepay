// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Price, Product, PriceId, ProductId } from "@zepay/domain"
import { Effect, Schema } from "effect"
import {
  LoadProduct,
  ProductPageMessage,
  ProductPageNoDeps,
  SaveProduct
} from "../src/pages/products/ProductPage.ts"

const productId = Schema.decodeSync(ProductId)("prod_01J00000000000000000000001")
const priceId = Schema.decodeSync(PriceId)("price_01J00000000000000000000001")
const at = "2026-11-29T09:12:00.000Z"

const product = Schema.decodeSync(Product)({
  id: productId,
  merchantId: "mer_01J00000000000000000000001",
  name: "Ledger for small shops",
  description: "A double-entry ledger",
  active: true,
  createdAt: at,
  updatedAt: at
})

const price = Schema.decodeSync(Price)({
  id: priceId,
  productId,
  type: "recurring",
  interval: "month",
  mainCurrency: "NGN",
  convertOtherCurrencies: true,
  active: true,
  currencyPrices: [{ priceId, amount: { currency: "NGN", amount: "800000" } }],
  createdAt: at,
  updatedAt: at
})

it.effect("loads a product, saves an edited name and shows the saved notice", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ProductPageNoDeps, { id: productId })
    s.expectExact(LoadProduct)
      .resolve(LoadProduct, ProductPageMessage.LoadedProduct({ product, prices: [price] }))
      .expect(HtmlLocator.label("Name", { exact: false })).toHaveValue("Ledger for small shops")
      .expect(Locator.text("Monthly")).toExist()
      .type(HtmlLocator.label("Name", { exact: false }), "Ledger Pro")
      .click(HtmlLocator.role("button", { name: "Save product" }))
      .expectExact(SaveProduct)
    const renamed = { ...product, name: "Ledger Pro" }
    s.resolve(SaveProduct, ProductPageMessage.SavedProduct({ product: renamed }))
      .expect(Locator.text("Product saved.")).toExist()
  }))
