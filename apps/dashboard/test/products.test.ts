// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Price, Product, PriceId, ProductId } from "@zepay/domain"
import { Effect, Option, Schema } from "effect"
import { ProductsPageNoDeps } from "../src/pages/products/ProductsPage.ts"
import {
  LoadSheet,
  ProductSheetMessage,
  ProductSheetNoDeps,
  SaveImages,
  SaveProduct,
  pictureProblems
} from "../src/pages/products/ProductSheet.ts"
import { AppRoute } from "../src/routes.ts"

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

const props = (id: ProductId | undefined) => ({
  productId: Option.fromUndefinedOr(id),
  creating: id === undefined,
  tab: Option.none<"active" | "archived">()
})

it.effect("lists products with no product form on the page", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ProductsPageNoDeps, {
      route: AppRoute.Products(),
      sheet: Option.none(),
      creating: false
    })
    s.loaded("products", { data: [product], hasMore: false })
    s.expect(Locator.text("Ledger for small shops")).toExist()
    s.expect(HtmlLocator.role("link", { name: "New product" })).toExist()
    s.expect(HtmlLocator.label("Name", { exact: false })).toBeAbsent()
    s.expect(HtmlLocator.label("Description", { exact: false })).toBeAbsent()
  }))

it.effect("loads a product in the sheet, saves an edited name and shows the saved notice", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ProductSheetNoDeps, props(productId))
    s.expectExact(LoadSheet)
      .resolve(
        LoadSheet,
        ProductSheetMessage.LoadedSheet({ product, prices: [price], images: [] })
      )
      .expect(HtmlLocator.label("Name", { exact: false })).toHaveValue("Ledger for small shops")
      .expect(Locator.text("Monthly")).toExist()
      .type(HtmlLocator.label("Name", { exact: false }), "Ledger Pro")
      .click(HtmlLocator.role("button", { name: "Save changes" }))
      .expectExact(SaveProduct)
    const renamed = { ...product, name: "Ledger Pro" }
    s.resolve(SaveProduct, ProductSheetMessage.SavedProduct({ product: renamed }))
      .expect(Locator.text("Product saved.")).toExist()
  }))

it.effect("asks before a sheet with unsaved edits closes", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ProductSheetNoDeps, props(productId))
    s.expectExact(LoadSheet).resolve(
      LoadSheet,
      ProductSheetMessage.LoadedSheet({ product, prices: [], images: [] })
    )
    s.type(HtmlLocator.label("Name", { exact: false }), "Ledger Pro")
      .click(HtmlLocator.role("button", { name: /^Cancel$/u }))
      .expect(Locator.text("Discard your changes?")).toExist()
      .expect(Locator.text("This product has edits you have not saved.")).toExist()
  }))

it.effect("saves the gallery after a picture is removed", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(ProductSheetNoDeps, props(productId))
    s.expectExact(LoadSheet).resolve(
      LoadSheet,
      ProductSheetMessage.LoadedSheet({
        product,
        prices: [],
        images: ["https://example.test/one.png", "https://example.test/two.png"]
      })
    )
    s.expect(Locator.text("Cover")).toExist()
      .click(HtmlLocator.role("button", { name: "Remove picture 2" }))
      .expectExact(SaveImages)
      .resolve(SaveImages, ProductSheetMessage.SavedImages({ urls: ["https://example.test/two.png"] }))
      .expect(Locator.text("Cover")).toExist()
  }))

it.effect("refuses a file that is not a picture, one over the limit, or too many", () =>
  Effect.gen(function*() {
    yield* Effect.void
    const gif = new File(["gif"], "one.gif", { type: "image/gif" })
    if (pictureProblems([gif], 4) === undefined) {
      throw new Error("a gif must be refused")
    }
    const huge = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "big.png", { type: "image/png" })
    if (pictureProblems([huge], 4) === undefined) {
      throw new Error("an oversized picture must be refused")
    }
    const png = new File(["png"], "one.png", { type: "image/png" })
    if (pictureProblems([png, png, png, png, png], 4) === undefined) {
      throw new Error("a fifth picture must be refused")
    }
    if (pictureProblems([png, png], 1) === undefined) {
      throw new Error("a picture with no room left must be refused")
    }
  }))
