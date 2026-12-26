import { PriceCreateRequest, ProductUpdateRequest } from "@zepay/api-spec"
import type {
  PriceCreateRequest as PriceCreateRequestBody,
  ProductUpdateRequest as ProductUpdateRequestBody
} from "@zepay/api-spec"
import {
  CurrencyCode,
  Money,
  Price,
  PriceId,
  Product,
  ProductId,
  currencyCodes,
  fromMinor,
  toMinor
} from "@zepay/domain"
import type { Money as MoneyType } from "@zepay/domain"
import { countryCurrencies } from "@zepay/core"
import { Command, Component, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Option, Schema } from "effect"
import {
  Badge,
  Button,
  ConfirmDialog,
  Drawer,
  FileDrop,
  Icon,
  IconButton,
  MoneyField,
  Segmented,
  SelectField,
  Switch,
  TextField,
  currencyItemsOf
} from "@zepay/ui"
import { FailureBlock } from "#components/FailureBlock"
import { formatMoney } from "#domain/money"
import { ProductsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute, productRoute, productsRoute } from "../../routes.ts"

export interface SheetDraftRow {
  readonly currency: string
  readonly amount: string
}

const draftRow = (currency: string): SheetDraftRow => ({ currency, amount: "" })

const nextCurrency = (rows: ReadonlyArray<SheetDraftRow>): string =>
  currencyCodes.find((code) => !rows.some((row) => row.currency === code)) ?? "USD"

const moneyOf = (row: SheetDraftRow): Option.Option<MoneyType> =>
  Option.match(Schema.decodeUnknownOption(CurrencyCode)(row.currency), {
    onNone: () => Option.none(),
    onSome: (currency) =>
      Option.map(toMinor(row.amount, currency), (amount) => ({ currency, amount }))
  })

const startCurrency = (country: string, prices: ReadonlyArray<Price>): string => {
  const latest = prices.reduce<Price | undefined>(
    (found, price) => (found === undefined || price.id > found.id ? price : found),
    undefined
  )
  return countryCurrencies.get(country) ?? latest?.mainCurrency ?? "NGN"
}

const amountProblem = (row: SheetDraftRow): string | undefined => {
  if (row.amount.trim() === "") {
    return "Enter an amount."
  }
  const money = moneyOf(row)
  if (Option.isNone(money)) {
    return `Enter a valid ${row.currency} amount.`
  }
  return money.value.amount > 0n ? undefined : "Enter an amount above zero."
}

const rowsAreValid = (rows: ReadonlyArray<SheetDraftRow>): boolean =>
  rows.every((row) => amountProblem(row) === undefined)

const currencyPricesOf = (rows: ReadonlyArray<SheetDraftRow>): ReadonlyArray<MoneyType> =>
  rows.flatMap((row) => {
    const money = moneyOf(row)
    return Option.isSome(money) ? [money.value] : []
  })

const draftRowsOf = (price: Price): ReadonlyArray<SheetDraftRow> =>
  price.currencyPrices.map((entry) => ({
    currency: entry.amount.currency,
    amount: fromMinor(entry.amount.amount, entry.amount.currency)
  }))

const kindOf = (value: string): { readonly type: "one_time" | "recurring"; readonly interval?: "month" | "year" } =>
  value === "month"
    ? { type: "recurring", interval: "month" }
    : value === "year"
      ? { type: "recurring", interval: "year" }
      : { type: "one_time" }

const kindLabel = (price: Price): string => {
  switch (price.type) {
    case "one_time":
      return "One-time"
    case "recurring":
      return price.interval === "year" ? "Yearly" : "Monthly"
  }
}

const currencyItems = currencyItemsOf(currencyCodes)

export const pictureLimit = 4

export const pictureProblems = (files: ReadonlyArray<File>, room: number): string | undefined => {
  const allowed = new Set(["image/jpeg", "image/png", "image/webp"])
  const wrong = files.find((file) => !allowed.has(file.type))
  if (wrong !== undefined) {
    return "Pictures must be JPEG, PNG or WebP."
  }
  const large = files.find((file) => file.size > 5 * 1024 * 1024)
  if (large !== undefined) {
    return "Each picture must be under 5 MB."
  }
  return files.length > room ? `A product shows ${pictureLimit} pictures.` : undefined
}

const paymentPageUrl = (id: ProductId): string =>
  typeof window === "undefined" ? `/p/${id}` : `${window.location.origin}/p/${id}`

const priceRequestOf = (model: {
  readonly kind: string
  readonly draftRows: ReadonlyArray<SheetDraftRow>
  readonly draftConvert: boolean
}): Option.Option<PriceCreateRequestBody> => {
  const [first, ...others] = currencyPricesOf(model.draftRows)
  if (first === undefined || !rowsAreValid(model.draftRows)) {
    return Option.none()
  }
  const kind = kindOf(model.kind)
  return Option.some({
    type: kind.type,
    ...(kind.interval === undefined ? undefined : { interval: kind.interval }),
    convertOtherCurrencies: model.draftConvert,
    currencyPrices: [first, ...others]
  })
}

const hasUnsavedWork = (model: {
  readonly dirty: boolean
  readonly addingPrice: boolean
  readonly draftRows: ReadonlyArray<SheetDraftRow>
}): boolean => model.dirty || (model.addingPrice && model.draftRows.some((row) => row.amount.trim() !== ""))

const moved = (
  urls: ReadonlyArray<string>,
  from: number,
  to: number
): ReadonlyArray<string> => {
  const next = [...urls]
  const [taken] = next.splice(from, 1)
  if (taken === undefined) {
    return urls
  }
  next.splice(to, 0, taken)
  return next
}

export const ProductSheetMessage = UiSchema.TaggedEnum({
  LoadedSheet: { product: Product, prices: Schema.Array(Price), images: Schema.Array(Schema.String) },
  FailedLoad: { failure: ZepayFailure },
  UpdatedName: { value: Schema.String },
  UpdatedDescription: { value: Schema.String },
  SubmittedSave: {},
  SavedProduct: { product: Product },
  ClickedArchive: {},
  ArchivedProduct: { product: Product },
  ClickedCopyLink: {},
  CopiedLink: {},
  FailedCopyLink: {},
  StartedAddPrice: {},
  CancelledAddPrice: {},
  CreatedWithoutPrice: { product: Product, failure: ZepayFailure },
  FailedPrice: { failure: ZepayFailure },
  PickedImages: { files: Schema.Array(Schema.instanceOf(File)) },
  UploadedImages: { urls: Schema.Array(Schema.String) },
  FailedImages: { problem: Schema.String },
  ClickedRemoveImage: { url: Schema.String },
  SavedImages: { urls: Schema.Array(Schema.String) },
  MovedImage: { from: Schema.Int, to: Schema.Int },
  ToggledLinkMode: {},
  UpdatedLink: { value: Schema.String },
  SubmittedLink: {},
  PickedKind: { value: Schema.String },
  UpdatedDraftAmount: { index: Schema.Int, value: Schema.String },
  PickedDraftCurrency: { index: Schema.Int, value: Schema.String },
  AddedDraftRow: {},
  RemovedDraftRow: { index: Schema.Int },
  ToggledDraftConvert: { checked: Schema.Boolean },
  SubmittedPrice: {},
  AddedPrice: { price: Price },
  StartedEditPrice: { id: PriceId },
  CancelledEditPrice: {},
  UpdatedEditAmount: { index: Schema.Int, value: Schema.String },
  PickedEditCurrency: { index: Schema.Int, value: Schema.String },
  AddedEditRow: {},
  RemovedEditRow: { index: Schema.Int },
  ToggledEditConvert: { checked: Schema.Boolean },
  SubmittedSavePrice: {},
  SavedPrice: { price: Price },
  RequestedClose: { reason: Schema.String },
  CancelledClose: {},
  ConfirmedClose: {},
  SettledSheet: {},
  SubmittedCreate: {},
  CreatedProduct: { id: ProductId },
  FailedAction: { failure: ZepayFailure }
})

export type ProductSheetMessage = typeof ProductSheetMessage.Type

export const ProductSheetModel = Schema.Struct({
  product: Schema.Option(Product),
  prices: Schema.Array(Price),
  images: Schema.Array(Schema.String),
  name: Schema.String,
  description: Schema.String,
  nameProblem: Schema.Option(Schema.String),
  saving: Schema.Boolean,
  dirty: Schema.Boolean,
  confirmClose: Schema.Boolean,
  failure: Schema.Option(ZepayFailure),
  notice: Schema.Option(Schema.String),
  imageProblem: Schema.Option(Schema.String),
  uploading: Schema.Boolean,
  linkMode: Schema.Boolean,
  link: Schema.String,
  kind: Schema.String,
  draftRows: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.String })),
  draftConvert: Schema.Boolean,
  draftChecked: Schema.Boolean,
  addingPrice: Schema.Boolean,
  priceFailure: Schema.Option(ZepayFailure),
  copy: Schema.Literals(["idle", "copied", "failed"]),
  editing: Schema.Option(PriceId),
  editRows: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.String })),
  editConvert: Schema.Boolean,
  editChecked: Schema.Boolean
})

export class LoadSheet extends Command.Service<LoadSheet>()("dashboard/LoadSheet", {
  args: { id: ProductId },
  success: ProductSheetMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id }) =>
        Effect.gen(function* () {
          const product = yield* zepay.products.get(id)
          const prices = yield* zepay.products.listPrices(id, { limit: 100 })
          const images = yield* zepay.products.listImages(id)
          return { product, prices: prices.data, images: images.data }
        }).pipe(
          Effect.match({
            onSuccess: ({ product, prices, images }) =>
              ProductSheetMessage.LoadedSheet({ product, prices, images }),
            onFailure: (failure) => ProductSheetMessage.FailedLoad({ failure })
          })
        )
    })
  )
}

export class CreateProduct extends Command.Service<CreateProduct>()("dashboard/CreateProduct", {
  args: {
    name: Schema.String,
    description: Schema.OptionFromUndefinedOr(Schema.String),
    price: PriceCreateRequest
  },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ name, description, price }) =>
        zepay.products
          .create({
            name,
            ...(Option.isSome(description) ? { description: description.value } : undefined)
          })
          .pipe(
            Effect.matchEffect({
              onSuccess: (product) =>
                zepay.products.createPrice(product.id, price).pipe(
                  Effect.match({
                    onSuccess: () => ProductSheetMessage.CreatedProduct({ id: product.id }),
                    onFailure: (failure) => ProductSheetMessage.CreatedWithoutPrice({ product, failure })
                  })
                ),
              onFailure: (failure) => Effect.succeed(ProductSheetMessage.FailedAction({ failure }))
            })
          )
    })
  )
}

export class SaveProduct extends Command.Service<SaveProduct>()("dashboard/SaveProduct", {
  args: { id: ProductId, request: ProductUpdateRequest },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id, request }) =>
        zepay.products.update(id, request).pipe(
          Effect.match({
            onSuccess: (product) => ProductSheetMessage.SavedProduct({ product }),
            onFailure: (failure) => ProductSheetMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class ArchiveProduct extends Command.Service<ArchiveProduct>()("dashboard/ArchiveProduct", {
  args: { id: ProductId },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.products.remove(id).pipe(
          Effect.match({
            onSuccess: (product) => ProductSheetMessage.ArchivedProduct({ product }),
            onFailure: (failure) => ProductSheetMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class UploadImages extends Command.Service<UploadImages>()("dashboard/UploadImages", {
  args: { id: ProductId, files: Schema.Array(Schema.instanceOf(File)) },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id, files }) =>
        Effect.gen(function* () {
          const current = yield* zepay.products.listImages(id)
          const room = pictureLimit - current.data.length
          const chosen = files.slice(0, Math.max(0, room))
          const urls = [...current.data]
          for (const file of chosen) {
            const uploaded = yield* zepay.media.uploadProductImage(id, file)
            urls.push(uploaded.url)
          }
          return urls
        }).pipe(
          Effect.match({
            onSuccess: (urls) => ProductSheetMessage.UploadedImages({ urls }),
            onFailure: (failure) => ProductSheetMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class SaveImages extends Command.Service<SaveImages>()("dashboard/SaveImages", {
  args: { id: ProductId, urls: Schema.Array(Schema.String) },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id, urls }) =>
        zepay.products.replaceImages(id, { urls }).pipe(
          Effect.match({
            onSuccess: (images) => ProductSheetMessage.SavedImages({ urls: images.data }),
            onFailure: (failure) => ProductSheetMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class CopyLink extends Command.Service<CopyLink>()("dashboard/CopyProductLink", {
  args: { text: Schema.String },
  success: ProductSheetMessage
}) {
  static readonly layer = this.toLayer(
    Effect.sync(() => ({ text }: { readonly text: string }) =>
      Effect.tryPromise({
        try: () => navigator.clipboard.writeText(text),
        catch: () => "clipboard_unavailable" as const
      }).pipe(
        Effect.match({
          onSuccess: () => ProductSheetMessage.CopiedLink(),
          onFailure: () => ProductSheetMessage.FailedCopyLink()
        })
      )
    )
  )
}

export class CreatePrice extends Command.Service<CreatePrice>()("dashboard/CreatePrice", {
  args: { id: ProductId, request: PriceCreateRequest },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id, request }) =>
        zepay.products.createPrice(id, request).pipe(
          Effect.match({
            onSuccess: (price) => ProductSheetMessage.AddedPrice({ price }),
            onFailure: (failure) => ProductSheetMessage.FailedPrice({ failure })
          })
        )
    })
  )
}

export class SavePrice extends Command.Service<SavePrice>()("dashboard/SavePrice", {
  args: {
    id: PriceId,
    convertOtherCurrencies: Schema.Boolean,
    currencyPrices: Schema.NonEmptyArray(Money)
  },
  success: ProductSheetMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const zepay = yield* Zepay
      return ({ id, convertOtherCurrencies, currencyPrices }) =>
        Effect.gen(function* () {
          yield* zepay.prices.update(id, { convertOtherCurrencies })
          return yield* zepay.prices.replaceCurrencyPrices(id, { currencyPrices })
        }).pipe(
          Effect.match({
            onSuccess: (price) => ProductSheetMessage.SavedPrice({ price }),
            onFailure: (failure) => ProductSheetMessage.FailedAction({ failure })
          })
        )
    })
  )
}

interface SheetProps {
  readonly productId: Option.Option<ProductId>
  readonly creating: boolean
  readonly tab: Option.Option<"active" | "archived">
  readonly country: string
}

const productOf = (model: SheetProps & { readonly product: Option.Option<Product> }): Product | undefined =>
  Option.getOrUndefined(model.product)

const leave = ($: {
  readonly props: SheetProps
}) => Router.push(AppRoute, productsRouteFor($.props.tab)).pipe(Command.asNoop)

const productsRouteFor = (tab: Option.Option<"active" | "archived">) =>
  Option.isSome(tab) ? AppRoute.Products({ search: { tab: tab.value } }) : productsRoute

const ProductSheetDef = Html.component({
  name: "ProductSheet",
  props: Schema.Struct({
    productId: Schema.Option(ProductId),
    creating: Schema.Boolean,
    tab: Schema.Option(Schema.Literals(["active", "archived"])),
    country: Schema.String
  }),
  model: ProductSheetModel,
  message: ProductSheetMessage
})

export const emptySheet = (currency: string): typeof ProductSheetModel.Type => ({
  product: Option.none(),
  prices: [],
  images: [],
  name: "",
  description: "",
  nameProblem: Option.none(),
  saving: false,
  dirty: false,
  confirmClose: false,
  failure: Option.none(),
  notice: Option.none(),
  imageProblem: Option.none(),
  uploading: false,
  linkMode: false,
  link: "",
  kind: "one_time",
  draftRows: [draftRow(currency)],
  draftConvert: true,
  draftChecked: false,
  addingPrice: false,
  priceFailure: Option.none(),
  copy: "idle",
  editing: Option.none(),
  editRows: [],
  editConvert: true,
  editChecked: false
})

export const ProductSheetNoDeps = ProductSheetDef.make({
  init: ($) => {
    const empty = emptySheet(startCurrency($.props.country, []))
    return Option.match($.props.productId, {
      onNone: () => ({ ...empty, addingPrice: true }),
      onSome: (id) => $.set(empty).run(LoadSheet.make({ id }))
    })
  },
  update: {
    LoadedSheet: ($, { product, prices, images }) =>
      $.set({
        ...$.model,
        product: Option.some(product),
        prices,
        images,
        addingPrice: prices.length === 0,
        draftRows: [draftRow(startCurrency($.props.country, prices))],
        name: product.name,
        description: product.description ?? "",
        dirty: false,
        nameProblem: Option.none(),
        failure: Option.none()
      }),
    FailedLoad: ($, { failure }) => $.set({ ...$.model, failure: Option.some(failure) }),
    UpdatedName: ($, { value }) =>
      $.set({ ...$.model, name: value, dirty: true, nameProblem: Option.none() }),
    UpdatedDescription: ($, { value }) => $.set({ ...$.model, description: value, dirty: true }),
    SubmittedSave: ($) => {
      const name = $.model.name.trim()
      if (name.length === 0) {
        return $.set({ ...$.model, nameProblem: Option.some("Give the product a name.") })
      }
      const description = $.model.description.trim()
      const request: ProductUpdateRequestBody = {
        name,
        description: description === "" ? null : description
      }
      const product = productOf({ ...$.props, product: $.model.product })
      return product === undefined || $.model.saving
        ? $.model
        : $.set({ ...$.model, saving: true, failure: Option.none(), notice: Option.none() }).run(
            SaveProduct.make({ id: product.id, request })
          )
    },
    SavedProduct: ($, { product }) =>
      $.set({
        ...$.model,
        product: Option.some(product),
        name: product.name,
        description: product.description ?? "",
        saving: false,
        dirty: false,
        notice: Option.some("Product saved."),
        failure: Option.none()
      }),
    ClickedArchive: ($) => {
      const product = productOf({ ...$.props, product: $.model.product })
      return product === undefined ? $.model : $.run(ArchiveProduct.make({ id: product.id }))
    },
    ArchivedProduct: ($, { product }) =>
      $.set({
        ...$.model,
        product: Option.some(product),
        notice: Option.some("Product archived. Its payment page no longer takes payments."),
        failure: Option.none()
      }),
    ClickedCopyLink: ($) => {
      const product = productOf({ ...$.props, product: $.model.product })
      return product === undefined
        ? $.model
        : $.set({ ...$.model, copy: "idle" }).run(CopyLink.make({ text: paymentPageUrl(product.id) }))
    },
    CopiedLink: ($) => $.set({ ...$.model, copy: "copied" }),
    FailedCopyLink: ($) => $.set({ ...$.model, copy: "failed" }),
    PickedImages: ($, { files }) => {
      const product = productOf({ ...$.props, product: $.model.product })
      if (product === undefined || $.model.uploading) {
        return $.model
      }
      const problem = pictureProblems(files, pictureLimit - $.model.images.length)
      return problem === undefined
        ? $.set({
            ...$.model,
            uploading: true,
            imageProblem: Option.none(),
            failure: Option.none()
          }).run(UploadImages.make({ id: product.id, files }))
        : $.set({ ...$.model, imageProblem: Option.some(problem) })
    },
    UploadedImages: ($, { urls }) =>
      $.set({
        ...$.model,
        images: urls,
        uploading: false,
        imageProblem: Option.none(),
        notice: Option.some("Pictures saved.")
      }),
    FailedImages: ($, { problem }) => $.set({ ...$.model, uploading: false, imageProblem: Option.some(problem) }),
    ClickedRemoveImage: ($, { url }) => {
      const product = productOf({ ...$.props, product: $.model.product })
      const urls = $.model.images.filter((candidate) => candidate !== url)
      return product === undefined
        ? $.model
        : $.set({ ...$.model, images: urls }).run(SaveImages.make({ id: product.id, urls }))
    },
    MovedImage: ($, { from, to }) => {
      const product = productOf({ ...$.props, product: $.model.product })
      const urls = moved($.model.images, from, to)
      return product === undefined
        ? $.model
        : $.set({ ...$.model, images: urls }).run(SaveImages.make({ id: product.id, urls }))
    },
    SavedImages: ($, { urls }) => $.set({ ...$.model, images: urls }),
    ToggledLinkMode: ($) => $.set({ ...$.model, linkMode: !$.model.linkMode, link: "" }),
    UpdatedLink: ($, { value }) => $.set({ ...$.model, link: value, imageProblem: Option.none() }),
    SubmittedLink: ($) => {
      const product = productOf({ ...$.props, product: $.model.product })
      if (product === undefined) {
        return $.model
      }
      const link = $.model.link.trim()
      if (!link.startsWith("https://") || !URL.canParse(link)) {
        return $.set({
          ...$.model,
          imageProblem: Option.some("Paste a link that starts with https://")
        })
      }
      if ($.model.images.length >= pictureLimit) {
        return $.set({
          ...$.model,
          imageProblem: Option.some(`A product shows ${pictureLimit} pictures.`)
        })
      }
      const urls = [...$.model.images, link]
      return $.set({ ...$.model, images: urls, link: "", linkMode: false }).run(
        SaveImages.make({ id: product.id, urls })
      )
    },
    StartedAddPrice: ($) =>
      $.set({ ...$.model, addingPrice: true, editing: Option.none(), notice: Option.none() }),
    CancelledAddPrice: ($) =>
      $.set({
        ...$.model,
        addingPrice: false,
        draftRows: [draftRow(startCurrency($.props.country, $.model.prices))],
        draftConvert: true,
        draftChecked: false,
        priceFailure: Option.none(),
        kind: "one_time"
      }),
    PickedKind: ($, { value }) => $.set({ ...$.model, kind: value }),
    UpdatedDraftAmount: ($, { index, value }) =>
      $.set({
        ...$.model,
        draftRows: $.model.draftRows.map((row, at) => (at === index ? { ...row, amount: value } : row))
      }),
    PickedDraftCurrency: ($, { index, value }) =>
      $.set({
        ...$.model,
        draftRows: $.model.draftRows.map((row, at) => (at === index ? { ...row, currency: value } : row))
      }),
    AddedDraftRow: ($) =>
      $.set({ ...$.model, draftRows: [...$.model.draftRows, draftRow(nextCurrency($.model.draftRows))] }),
    RemovedDraftRow: ($, { index }) =>
      $.set({
        ...$.model,
        draftRows:
          $.model.draftRows.length <= 1
            ? $.model.draftRows
            : $.model.draftRows.filter((_row, at) => at !== index)
      }),
    ToggledDraftConvert: ($, { checked }) => $.set({ ...$.model, draftConvert: checked }),
    SubmittedPrice: ($) => {
      const product = productOf({ ...$.props, product: $.model.product })
      if (product === undefined || $.model.saving) {
        return $.model
      }
      return Option.match(priceRequestOf($.model), {
        onNone: () => $.set({ ...$.model, draftChecked: true }),
        onSome: (request) =>
          $.set({ ...$.model, saving: true, draftChecked: false, priceFailure: Option.none() }).run(
            CreatePrice.make({ id: product.id, request })
          )
      })
    },
    AddedPrice: ($, { price }) => {
      const prices = [...$.model.prices, price]
      const next = {
        ...$.model,
        prices,
        saving: false,
        addingPrice: false,
        priceFailure: Option.none(),
        notice: Option.some("Price added."),
        draftRows: [draftRow(startCurrency($.props.country, prices))],
        draftConvert: true,
        kind: "one_time"
      }
      return $.props.creating
        ? $.set(next).run(
            Router.push(AppRoute, productRoute(price.productId, Option.getOrUndefined($.props.tab))).pipe(
              Command.asNoop
            )
          )
        : $.set(next)
    },
    FailedPrice: ($, { failure }) =>
      $.set({ ...$.model, saving: false, priceFailure: Option.some(failure) }),
    StartedEditPrice: ($, { id }) => {
      const price = $.model.prices.find((entry) => entry.id === id)
      return price === undefined
        ? $.model
        : $.set({
            ...$.model,
            editing: Option.some(id),
            addingPrice: $.model.prices.length === 0,
            editRows: draftRowsOf(price),
            editConvert: price.convertOtherCurrencies,
            editChecked: false
          })
    },
    CancelledEditPrice: ($) => $.set({ ...$.model, editing: Option.none(), editChecked: false }),
    UpdatedEditAmount: ($, { index, value }) =>
      $.set({
        ...$.model,
        editRows: $.model.editRows.map((row, at) => (at === index ? { ...row, amount: value } : row))
      }),
    PickedEditCurrency: ($, { index, value }) =>
      $.set({
        ...$.model,
        editRows: $.model.editRows.map((row, at) => (at === index ? { ...row, currency: value } : row))
      }),
    AddedEditRow: ($) =>
      $.set({ ...$.model, editRows: [...$.model.editRows, draftRow(nextCurrency($.model.editRows))] }),
    RemovedEditRow: ($, { index }) =>
      $.set({
        ...$.model,
        editRows:
          $.model.editRows.length <= 1
            ? $.model.editRows
            : $.model.editRows.filter((_row, at) => at !== index)
      }),
    ToggledEditConvert: ($, { checked }) => $.set({ ...$.model, editConvert: checked }),
    SubmittedSavePrice: ($) => {
      const id = Option.getOrUndefined($.model.editing)
      if (id === undefined) {
        return $.model
      }
      const currencyPrices = currencyPricesOf($.model.editRows)
      const [firstMoney, ...otherMoneys] = currencyPrices
      if (firstMoney === undefined || !rowsAreValid($.model.editRows)) {
        return $.set({ ...$.model, editChecked: true })
      }
      return $.set({ ...$.model, saving: true, editChecked: false }).run(
        SavePrice.make({
          id,
          convertOtherCurrencies: $.model.editConvert,
          currencyPrices: [firstMoney, ...otherMoneys]
        })
      )
    },
    SavedPrice: ($, { price }) =>
      $.set({
        ...$.model,
        prices: $.model.prices.map((entry) => (entry.id === price.id ? price : entry)),
        editing: Option.none(),
        saving: false,
        notice: Option.some("Price saved."),
        editChecked: false
      }),
    RequestedClose: ($) =>
      hasUnsavedWork($.model)
        ? $.set({ ...$.model, confirmClose: true })
        : $.run(leave($)),
    CancelledClose: ($) => $.set({ ...$.model, confirmClose: false }),
    ConfirmedClose: ($) => $.set({ ...$.model, confirmClose: false }).run(leave($)),
    SettledSheet: ($) => $.model,
    SubmittedCreate: ($) => {
      if ($.model.saving) {
        return $.model
      }
      const name = $.model.name.trim()
      const price = priceRequestOf($.model)
      if (name.length === 0 || Option.isNone(price)) {
        return $.set({
          ...$.model,
          nameProblem: name.length === 0 ? Option.some("Give the product a name.") : Option.none(),
          draftChecked: true
        })
      }
      const description = $.model.description.trim()
      return $.set({ ...$.model, saving: true, draftChecked: false, failure: Option.none() }).run(
        CreateProduct.make({
          name,
          description: description === "" ? Option.none() : Option.some(description),
          price: price.value
        })
      )
    },
    CreatedWithoutPrice: ($, { product, failure }) =>
      $.set({
        ...$.model,
        product: Option.some(product),
        name: product.name,
        description: product.description ?? "",
        dirty: false,
        saving: false,
        priceFailure: Option.some(failure)
      }),
    CreatedProduct: ($, { id }) =>
      $.set({ ...$.model, saving: false }).run(
        Router.push(AppRoute, productRoute(id, Option.getOrUndefined($.props.tab))).pipe(
          Command.asNoop
        )
      ),
    FailedAction: ($, { failure }) =>
      $.set({ ...$.model, saving: false, uploading: false, failure: Option.some(failure) })
  },
  view: (h, model) => {
    const product = Option.getOrUndefined(model.product)
    const editing = Option.getOrUndefined(model.editing)
    const creating = h.props.creating
    const priceNotSaved = creating && product !== undefined
    const failure = Option.match(model.failure, {
      onNone: () => undefined,
      onSome: (found) => FailureBlock(h, found)
    })
    return h.div.children(
      Drawer(h, {
        key: "product-sheet",
        open: true,
        title: product?.name ?? (creating ? "New product" : "Product"),
        onOpen: () => ProductSheetMessage.SettledSheet(),
        onClose: () => ProductSheetMessage.RequestedClose({ reason: "close" }),
        onSettled: () => ProductSheetMessage.SettledSheet(),
        body: h.div.class("sheet-stack").children(
          product === undefined ? undefined : PaymentPageLink(h, model, product),
          creating ? undefined : failure,
          Option.match(model.notice, {
            onNone: () => undefined,
            onSome: (notice) => h.p.class("ds-notice").attr("role", "status").children(notice)
          }),
          priceNotSaved
            ? undefined
            : h.section.class("sheet-section").children(
                h.p.class("sheet-section-title").children("Details"),
                h.div.class("ds-form").children(
                  TextField(h, {
                    name: "product-name",
                    label: "Name",
                    value: model.name,
                    required: true,
                    placeholder: "Ledger",
                    ...(Option.isSome(model.nameProblem) ? { invalid: model.nameProblem.value } : undefined),
                    onInput: (value) => ProductSheetMessage.UpdatedName({ value })
                  }),
                  TextField(h, {
                    name: "product-description",
                    label: "Description",
                    value: model.description,
                    optional: true,
                    maxLength: 2000,
                    placeholder: "What the shopper gets",
                    onInput: (value) => ProductSheetMessage.UpdatedDescription({ value })
                  })
                )
              ),
          creating ? undefined : PicturesSection(h, model),
          creating
            ? h.section.class("sheet-section").children(
                h.p.class("sheet-section-title").children("Price"),
                PriceForm(h, model, creating),
                failure
              )
            : product === undefined
              ? undefined
              : PricesSection(h, model, editing)
        ),
        footer: h.div.class("sheet-foot-row").children(
          creating || product === undefined || !product.active
            ? undefined
            : h.div.class("sheet-foot-actions").children(
                IconButton(h, {
                  icon: "trash",
                  label: "Archive",
                  tooltip: "Archive this product",
                  variant: "ghost"
                }).on("click", ProductSheetMessage.ClickedArchive())
              ),
          h.div.class("sheet-foot-actions").children(
            creating
              ? Button(h, {
                  label: priceNotSaved ? "Save price" : "Create product",
                  variant: "primary",
                  loading: model.saving
                }).on(
                  "click",
                  priceNotSaved ? ProductSheetMessage.SubmittedPrice() : ProductSheetMessage.SubmittedCreate()
                )
              : Button(h, {
                  label: "Save changes",
                  variant: "primary",
                  loading: model.saving,
                  disabled: product === undefined
                }).on("click", ProductSheetMessage.SubmittedSave())
          )
        )
      }),
      ConfirmClose(h, model)
    )
  }
})

const PaymentPageLink = (
  h: Html.H<ProductSheetMessage>,
  model: typeof ProductSheetModel.Type,
  product: Product
) => {
  if (!product.active) {
    return undefined
  }
  if (!model.prices.some((price) => price.active)) {
    return h.p.class("share-empty").children("Add a price before you can share this product.")
  }
  const url = paymentPageUrl(product.id)
  return h.section.class("share-box").attr("aria-label", "Payment page").children(
    h.p.class("sheet-section-title").children("Payment page"),
    h.p.class("share-url").children(url.replace(/^https?:\/\//u, "")),
    h.div.class("share-actions").children(
      Button(h, {
        label: model.copy === "copied" ? "Copied" : "Copy link",
        icon: model.copy === "copied" ? "check" : "copy",
        variant: "primary"
      }).on("click", ProductSheetMessage.ClickedCopyLink()),
      h.a
        .class("ds-btn", "ds-btn-secondary")
        .attr("href", url)
        .attr("target", "_blank")
        .attr("rel", "noopener")
        .children(Icon(h, { name: "external", size: 16 }), "Open")
    ),
    model.copy === "failed"
      ? h.p.class("ds-error").attr("role", "alert").children("Copy did not work. Select the address and copy it.")
      : undefined
  )
}

const ConfirmClose = (h: Html.H<ProductSheetMessage>, model: typeof ProductSheetModel.Type) =>
  model.confirmClose
    ? ConfirmDialog(h, {
        key: "discard-changes",
        title: "Discard your changes?",
        body: "This product has edits you have not saved.",
        confirm: "Discard",
        onCancel: ProductSheetMessage.CancelledClose(),
        onConfirm: ProductSheetMessage.ConfirmedClose(),
        onSettled: ProductSheetMessage.SettledSheet()
      })
    : undefined

const PicturesSection = (
  h: Html.H<ProductSheetMessage>,
  model: typeof ProductSheetModel.Type
) =>
  h.section.class("sheet-section").children(
    h.div.class("sheet-section-head").children(
      h.p.class("sheet-section-title").children("Pictures"),
      h.div.class("ds-section-actions").children(
        h.span.class("ds-inline-meta").children(`${model.images.length} of ${pictureLimit}`),
        IconButton(h, {
          icon: model.linkMode ? "close" : "link",
          label: model.linkMode ? "Hide the link field" : "Use a link instead",
          tooltip: model.linkMode ? "Hide the link field" : "Use a link instead of a file",
          variant: "ghost"
        }).on("click", ProductSheetMessage.ToggledLinkMode())
      )
    ),
    model.images.length === 0
      ? undefined
      : h.ol.class("sheet-images").children(
          model.images.map((url, index) =>
            h.li
              .key(url)
              .class("sheet-image", index === 0 && "is-cover")
              .draggable(
                { "application/x-zepay-image": String(index) },
                { effectAllowed: "move" }
              )
              .dropTarget({ accepts: ["application/x-zepay-image"], dropEffect: "move" })
              .on("drop", ({ data }) =>
                ProductSheetMessage.MovedImage({
                  from: Number(data["application/x-zepay-image"] ?? index),
                  to: index
                })
              )
              .children(
                h.img
                  .class("sheet-image-preview")
                  .attr("src", url)
                  .attr("alt", index === 0 ? "Cover picture" : `Picture ${index + 1}`)
                  .attr("loading", "lazy"),
                index === 0
                  ? h.span.class("sheet-image-badge").children("Cover")
                  : undefined,
                h.div.class("sheet-image-actions").children(
                  index === 0
                    ? undefined
                    : IconButton(h, {
                        icon: "arrowLeft",
                        label: `Make picture ${index + 1} the cover`,
                        tooltip: "Make this the cover",
                        variant: "ghost"
                      }).on("click", ProductSheetMessage.MovedImage({ from: index, to: 0 })),
                  IconButton(h, {
                    icon: "trash",
                    label: `Remove picture ${index + 1}`,
                    tooltip: "Remove this picture",
                    variant: "ghost"
                  }).on("click", ProductSheetMessage.ClickedRemoveImage({ url }))
                )
              )
          )
        ),
    model.uploading
      ? h.div.class("ds-drop", "is-uploading").children(
          h.span.class("ds-spinner").attr("aria-hidden", "true"),
          h.span.class("ds-drop-copy").children(
            h.span.class("ds-drop-title").children("Uploading pictures…"),
            h.span.class("ds-drop-hint").children("Keep this sheet open.")
          )
        )
      : model.images.length >= pictureLimit
        ? h.p.class("ds-hint").children(`This product shows ${pictureLimit} pictures.`)
        : FileDrop(h, {
            name: "product-pictures",
            label: model.images.length === 0 ? "Add pictures" : "Add another picture",
            multiple: true,
            onFiles: (files) => ProductSheetMessage.PickedImages({ files })
          }),
    Option.match(model.imageProblem, {
      onNone: () => undefined,
      onSome: (problem) => h.p.class("ds-error").attr("role", "alert").children(problem)
    }),
    model.linkMode
      ? h.div.class("sheet-link-row").children(
          TextField(h, {
            name: "product-picture-link",
            label: "Picture link",
            value: model.link,
            type: "url",
            inputMode: "url",
            placeholder: "https://example.com/ledger.jpg",
            hideLabel: true,
            onInput: (value) => ProductSheetMessage.UpdatedLink({ value })
          }),
          IconButton(h, {
            icon: "plus",
            label: "Add picture",
            tooltip: "Add this picture",
            variant: "soft"
          }).on(
            "click",
            ProductSheetMessage.SubmittedLink()
          )
        )
      : undefined
  )

const CurrencyRows = (
  h: Html.H<ProductSheetMessage>,
  options: {
    readonly rows: ReadonlyArray<SheetDraftRow>
    readonly checked: boolean
    readonly onCurrency: (index: number, value: string) => ProductSheetMessage
    readonly onAmount: (index: number, value: string) => ProductSheetMessage
    readonly onAdd: () => ProductSheetMessage
    readonly onRemove: (index: number) => ProductSheetMessage
  }
) =>
  h.div.class("price-currency-rows").children(
    options.rows.map((row, index) => {
      const problem = options.checked ? amountProblem(row) : undefined
      return h.div
        .key(`${index}-${row.currency}`)
        .class("price-currency-row", options.rows.length === 1 && "is-single")
        .children(
          SelectField(h, {
            key: `currency-${index}`,
            props: {
              name: `currency-${index}`,
              label: "Currency",
              value: row.currency,
              placeholder: "Currency",
              hint: "",
              invalid: "",
              compact: false,
              disabled: false,
              hideLabel: false,
              items: currencyItems
            },
            onEmit: ({ value }) => options.onCurrency(index, value)
          }),
          MoneyField(h, {
            name: `amount-${index}`,
            label: "Amount",
            currency: row.currency,
            value: row.amount,
            ...(problem === undefined ? undefined : { invalid: problem }),
            onInput: (value) => options.onAmount(index, value)
          }),
          options.rows.length === 1
            ? undefined
            : IconButton(h, {
                icon: "close",
                label: `Remove ${row.currency}`,
                tooltip: "Remove this currency",
                variant: "ghost"
              }).on("click", options.onRemove(index))
        )
    }),
    h.div.class("ds-form-actions").children(
      IconButton(h, {
        icon: "plus",
        label: "Add currency",
        tooltip: "Add a currency",
        variant: "soft"
      }).on(
        "click",
        options.onAdd()
      )
    )
  )

const convertHint = "The first currency is the main currency. Shoppers in another currency pay its converted amount unless you set one."

const PriceForm = (
  h: Html.H<ProductSheetMessage>,
  model: typeof ProductSheetModel.Type,
  creating: boolean
) =>
  h.div.class("price-editor").children(
    Segmented(h, {
      label: "Billing",
      value: model.kind,
      segments: [
        { value: "one_time", label: "One-time" },
        { value: "month", label: "Monthly" },
        { value: "year", label: "Yearly" }
      ],
      onPick: (value) => ProductSheetMessage.PickedKind({ value })
    }),
    CurrencyRows(h, {
      rows: model.draftRows,
      checked: model.draftChecked,
      onCurrency: (index, value) => ProductSheetMessage.PickedDraftCurrency({ index, value }),
      onAmount: (index, value) => ProductSheetMessage.UpdatedDraftAmount({ index, value }),
      onAdd: () => ProductSheetMessage.AddedDraftRow(),
      onRemove: (index) => ProductSheetMessage.RemovedDraftRow({ index })
    }),
    Switch(h, {
      key: "draft-convert",
      props: {
        label: "Convert for other currencies",
        checked: model.draftConvert,
        name: "draft-convert"
      },
      onEmit: {
        Toggled: ({ checked }) => ProductSheetMessage.ToggledDraftConvert({ checked })
      }
    }),
    h.p.class("ds-hint").children(convertHint),
    Option.match(model.priceFailure, {
      onNone: () => undefined,
      onSome: (failure) =>
        h.div.class("price-failure").children(
          h.p.class("price-failure-title").attr("role", "alert").children(
            creating
              ? "Your product was created, but the price was not saved."
              : "The price was not saved."
          ),
          FailureBlock(h, failure)
        )
    })
  )

const PricesSection = (
  h: Html.H<ProductSheetMessage>,
  model: typeof ProductSheetModel.Type,
  editing: PriceId | undefined
) =>
  h.section.class("sheet-section").children(
    h.p.class("sheet-section-title").children("Prices"),
    model.prices.length === 0
      ? undefined
      : h.div.class("sheet-prices").children(
          model.prices.map((price) =>
            PriceCard(h, model, price, editing === price.id)
          )
        ),
    model.addingPrice
      ? h.div.class("price-add").children(
          PriceForm(h, model, false),
          h.div.class("ds-form-actions").children(
            Button(h, { label: "Add price", variant: "primary", icon: "plus", loading: model.saving }).on(
              "click",
              ProductSheetMessage.SubmittedPrice()
            ),
            model.prices.length === 0
              ? undefined
              : IconButton(h, {
                  icon: "close",
                  label: "Cancel new price",
                  tooltip: "Cancel this new price",
                  variant: "ghost"
                }).on("click", ProductSheetMessage.CancelledAddPrice())
          )
        )
      : h.div.class("price-add").children(
          Button(h, { label: "Add a price", icon: "plus" }).on("click", ProductSheetMessage.StartedAddPrice())
        )
  )

const PriceCard = (
  h: Html.H<ProductSheetMessage>,
  model: typeof ProductSheetModel.Type,
  price: Price,
  editing: boolean
) =>
  h.div.key(price.id).class("price-card").children(
    h.div.class("price-card-head").children(
      h.div.class("ds-cell-stack").children(
        h.span.class("ds-cell-title").children(kindLabel(price)),
        h.span.class("ds-cell-meta").children(
          price.currencyPrices.map((entry) => formatMoney(entry.amount)).join(" · ")
        )
      ),
      Badge(
        h,
        price.convertOtherCurrencies ? "Converts other currencies" : "Set currencies only",
        "neutral"
      ),
      editing
        ? undefined
        : IconButton(h, {
          icon: "settingsSliders",
          label: "Edit",
          tooltip: "Edit this price",
          variant: "ghost"
        }).on(
          "click",
          ProductSheetMessage.StartedEditPrice({ id: price.id })
        )
    ),
    editing
      ? h.div.class("price-editor").children(
          CurrencyRows(h, {
            rows: model.editRows,
            checked: model.editChecked,
            onCurrency: (index, value) => ProductSheetMessage.PickedEditCurrency({ index, value }),
            onAmount: (index, value) => ProductSheetMessage.UpdatedEditAmount({ index, value }),
            onAdd: () => ProductSheetMessage.AddedEditRow(),
            onRemove: (index) => ProductSheetMessage.RemovedEditRow({ index })
          }),
          Switch(h, {
            key: `convert-${price.id}`,
            props: {
              label: "Convert for other currencies",
              checked: model.editConvert,
              name: `convert-${price.id}`
            },
            onEmit: {
              Toggled: ({ checked }) => ProductSheetMessage.ToggledEditConvert({ checked })
            }
          }),
          h.div.class("ds-form-actions").children(
            Button(h, { label: "Save price", variant: "primary", loading: model.saving }).on(
              "click",
              ProductSheetMessage.SubmittedSavePrice()
            ),
            IconButton(h, {
              icon: "close",
              label: "Cancel",
              tooltip: "Cancel this price edit",
              variant: "ghost"
            }).on(
              "click",
              ProductSheetMessage.CancelledEditPrice()
            )
          )
        )
      : undefined
  )

const commandLayers = Layer.mergeAll(
  LoadSheet.layer,
  CreateProduct.layer,
  SaveProduct.layer,
  ArchiveProduct.layer,
  UploadImages.layer,
  SaveImages.layer,
  CreatePrice.layer,
  SavePrice.layer,
  CopyLink.layer
)

export const ProductSheet = ProductSheetNoDeps.pipe(Component.provide(commandLayers))
