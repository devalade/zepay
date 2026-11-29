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
import { Command, Component, Head, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Layer, Option, Schema } from "effect"
import {
  Badge,
  Button,
  IconButton,
  MoneyField,
  Section,
  Segmented,
  SelectField,
  Switch,
  TextField
} from "@zepay/ui"
import { FailureBlock } from "#components/FailureBlock"
import { formatMoney } from "#domain/money"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute, productsRoute } from "../../routes.ts"

export const ProductPageMessage = UiSchema.TaggedEnum({
  LoadedProduct: { product: Product, prices: Schema.Array(Price) },
  FailedLoad: { failure: ZepayFailure },
  UpdatedName: { value: Schema.String },
  UpdatedDescription: { value: Schema.String },
  UpdatedImageUrl: { value: Schema.String },
  SubmittedSave: {},
  SavedProduct: { product: Product },
  ClickedArchive: {},
  ArchivedProduct: { product: Product },
  ClickedCopyLink: {},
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
  FailedAction: { failure: ZepayFailure }
})

export type ProductPageMessage = typeof ProductPageMessage.Type

interface DraftRow {
  readonly currency: string
  readonly amount: string
}

const draftRow = (currency: string): DraftRow => ({ currency, amount: "" })

const nextCurrency = (rows: ReadonlyArray<DraftRow>): string =>
  currencyCodes.find((code) => !rows.some((row) => row.currency === code)) ?? "USD"

const moneyOf = (row: DraftRow): Option.Option<MoneyType> =>
  Option.match(Schema.decodeUnknownOption(CurrencyCode)(row.currency), {
    onNone: () => Option.none(),
    onSome: (currency) =>
      Option.map(toMinor(row.amount, currency), (amount) => ({ currency, amount }))
  })

const currencyPricesOf = (rows: ReadonlyArray<DraftRow>): ReadonlyArray<MoneyType> =>
  rows.flatMap((row) => {
    const money = moneyOf(row)
    return Option.isSome(money) ? [money.value] : []
  })

const draftRowsOf = (price: Price): ReadonlyArray<DraftRow> =>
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

const currencyItems = currencyCodes.map((currency) => ({ value: currency, label: currency }))

export const ProductPageNoDeps = Html.component({
  name: "ProductPage",
  props: Schema.Struct({ id: ProductId }),
  model: Schema.Struct({
    product: Schema.Option(Product),
    prices: Schema.Array(Price),
    name: Schema.String,
    description: Schema.String,
    imageUrl: Schema.String,
    saving: Schema.Boolean,
    failure: Schema.Option(ZepayFailure),
    notice: Schema.Option(Schema.String),
    kind: Schema.String,
    draftRows: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.String })),
    draftConvert: Schema.Boolean,
    draftProblem: Schema.Option(Schema.String),
    editing: Schema.Option(PriceId),
    editRows: Schema.Array(Schema.Struct({ currency: Schema.String, amount: Schema.String })),
    editConvert: Schema.Boolean,
    editProblem: Schema.Option(Schema.String)
  }),
  message: ProductPageMessage
}).make({
  init: ($) =>
    $.set({
      product: Option.none(),
      prices: [],
      name: "",
      description: "",
      imageUrl: "",
      saving: false,
      failure: Option.none(),
      notice: Option.none(),
      kind: "one_time",
      draftRows: [draftRow("NGN")],
      draftConvert: true,
      draftProblem: Option.none(),
      editing: Option.none(),
      editRows: [],
      editConvert: true,
      editProblem: Option.none()
    }).run(LoadProduct.make({ id: $.props.id })),
  update: ($, message) =>
    ProductPageMessage.match(message, {
      LoadedProduct: ({ product, prices }) =>
        $.set({
          ...$.model,
          product: Option.some(product),
          prices,
          name: product.name,
          description: product.description ?? "",
          imageUrl: product.imageUrl ?? ""
        }),
      FailedLoad: ({ failure }) => $.set({ ...$.model, failure: Option.some(failure) }),
      UpdatedName: ({ value }) => $.set({ ...$.model, name: value }),
      UpdatedDescription: ({ value }) => $.set({ ...$.model, description: value }),
      UpdatedImageUrl: ({ value }) => $.set({ ...$.model, imageUrl: value }),
      SubmittedSave: () => {
        const product = Option.getOrUndefined($.model.product)
        if (product === undefined || $.model.saving) {
          return $.model
        }
        const description = $.model.description.trim()
        const imageUrl = $.model.imageUrl.trim()
        const request: ProductUpdateRequestBody = {
          name: $.model.name.trim(),
          description: description === "" ? null : description,
          imageUrl: imageUrl === "" ? null : imageUrl
        }
        return $.set({ ...$.model, saving: true, failure: Option.none(), notice: Option.none() }).run(
          SaveProduct.make({ id: product.id, request })
        )
      },
      SavedProduct: ({ product }) =>
        $.set({
          ...$.model,
          product: Option.some(product),
          name: product.name,
          description: product.description ?? "",
          imageUrl: product.imageUrl ?? "",
          saving: false,
          notice: Option.some("Product saved."),
          failure: Option.none()
        }),
      ClickedArchive: () => {
        const product = Option.getOrUndefined($.model.product)
        return product === undefined ? $.model : $.run(ArchiveProduct.make({ id: product.id }))
      },
      ArchivedProduct: ({ product }) =>
        $.set({
          ...$.model,
          product: Option.some(product),
          notice: Option.some("Product archived. Its payment page no longer takes payments."),
          failure: Option.none()
        }),
      ClickedCopyLink: () => {
        const product = Option.getOrUndefined($.model.product)
        if (product !== undefined && typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
          // The clipboard write is fire-and-forget; the notice is the feedback.
          void navigator.clipboard.writeText(paymentPageUrl(product.id)).catch(() => undefined)
        }
        return $.set({ ...$.model, notice: Option.some("Payment page link copied.") })
      },
      PickedKind: ({ value }) => $.set({ ...$.model, kind: value }),
      UpdatedDraftAmount: ({ index, value }) =>
        $.set({
          ...$.model,
          draftRows: $.model.draftRows.map((row, at) => (at === index ? { ...row, amount: value } : row)),
          draftProblem: Option.none()
        }),
      PickedDraftCurrency: ({ index, value }) =>
        $.set({
          ...$.model,
          draftRows: $.model.draftRows.map((row, at) => (at === index ? { ...row, currency: value } : row)),
          draftProblem: Option.none()
        }),
      AddedDraftRow: () =>
        $.set({ ...$.model, draftRows: [...$.model.draftRows, draftRow(nextCurrency($.model.draftRows))] }),
      RemovedDraftRow: ({ index }) =>
        $.set({
          ...$.model,
          draftRows:
            $.model.draftRows.length <= 1
              ? $.model.draftRows
              : $.model.draftRows.filter((_row, at) => at !== index)
        }),
      ToggledDraftConvert: ({ checked }) => $.set({ ...$.model, draftConvert: checked }),
      SubmittedPrice: () => {
        const product = Option.getOrUndefined($.model.product)
        if (product === undefined) {
          return $.model
        }
        const currencyPrices = currencyPricesOf($.model.draftRows)
        const [firstMoney, ...otherMoneys] = currencyPrices
        if (firstMoney === undefined || currencyPrices.length !== $.model.draftRows.length) {
          return $.set({ ...$.model, draftProblem: Option.some("Enter an amount for each currency.") })
        }
        const kind = kindOf($.model.kind)
        const request: PriceCreateRequestBody = {
          type: kind.type,
          ...(kind.interval === undefined ? undefined : { interval: kind.interval }),
          convertOtherCurrencies: $.model.draftConvert,
          currencyPrices: [firstMoney, ...otherMoneys]
        }
        return $.set({ ...$.model, saving: true, failure: Option.none(), draftProblem: Option.none() }).run(
          CreatePrice.make({ id: product.id, request })
        )
      },
      AddedPrice: ({ price }) =>
        $.set({
          ...$.model,
          prices: [...$.model.prices, price],
          saving: false,
          notice: Option.some("Price added."),
          draftRows: [draftRow("NGN")],
          draftConvert: true,
          kind: "one_time"
        }),
      StartedEditPrice: ({ id }) => {
        const price = $.model.prices.find((entry) => entry.id === id)
        return price === undefined
          ? $.model
          : $.set({
              ...$.model,
              editing: Option.some(id),
              editRows: draftRowsOf(price),
              editConvert: price.convertOtherCurrencies,
              editProblem: Option.none()
            })
      },
      CancelledEditPrice: () => $.set({ ...$.model, editing: Option.none(), editProblem: Option.none() }),
      UpdatedEditAmount: ({ index, value }) =>
        $.set({
          ...$.model,
          editRows: $.model.editRows.map((row, at) => (at === index ? { ...row, amount: value } : row)),
          editProblem: Option.none()
        }),
      PickedEditCurrency: ({ index, value }) =>
        $.set({
          ...$.model,
          editRows: $.model.editRows.map((row, at) => (at === index ? { ...row, currency: value } : row)),
          editProblem: Option.none()
        }),
      AddedEditRow: () =>
        $.set({ ...$.model, editRows: [...$.model.editRows, draftRow(nextCurrency($.model.editRows))] }),
      RemovedEditRow: ({ index }) =>
        $.set({
          ...$.model,
          editRows:
            $.model.editRows.length <= 1
              ? $.model.editRows
              : $.model.editRows.filter((_row, at) => at !== index)
        }),
      ToggledEditConvert: ({ checked }) => $.set({ ...$.model, editConvert: checked }),
      SubmittedSavePrice: () => {
        const id = Option.getOrUndefined($.model.editing)
        if (id === undefined) {
          return $.model
        }
        const currencyPrices = currencyPricesOf($.model.editRows)
        const [firstMoney, ...otherMoneys] = currencyPrices
        if (firstMoney === undefined || currencyPrices.length !== $.model.editRows.length) {
          return $.set({ ...$.model, editProblem: Option.some("Enter an amount for each currency.") })
        }
        return $.set({ ...$.model, saving: true, editProblem: Option.none() }).run(
          SavePrice.make({
            id,
            convertOtherCurrencies: $.model.editConvert,
            currencyPrices: [firstMoney, ...otherMoneys]
          })
        )
      },
      SavedPrice: ({ price }) =>
        $.set({
          ...$.model,
          prices: $.model.prices.map((entry) => (entry.id === price.id ? price : entry)),
          editing: Option.none(),
          saving: false,
          notice: Option.some("Price saved."),
          editProblem: Option.none()
        }),
      FailedAction: ({ failure }) =>
        $.set({ ...$.model, saving: false, failure: Option.some(failure) })
    }),
  head: () => [Head.title("Product")],
  view: (h, model) => {
    const product = Option.getOrUndefined(model.product)
    if (product === undefined) {
      return h.div.class("page").children(
        Option.match(model.failure, {
          onNone: () => h.p.class("footnote").children("Loading this product…"),
          onSome: (failure) => FailureBlock(h, failure)
        })
      )
    }
    const editing = Option.getOrUndefined(model.editing)
    return h.div.class("page").children(
      h.div.class("page-actions").children(
        h.a
          .class("ds-btn ds-btn-sm ds-btn-ghost")
          .attr("href", AppRoute.print(productsRoute))
          .children("All products"),
        Badge(h, product.active ? "Active" : "Archived", product.active ? "ok" : "neutral"),
        Button(h, {
          label: "Copy payment page link",
          size: "sm",
          variant: "soft",
          icon: "link"
        }).on("click", ProductPageMessage.ClickedCopyLink()),
        product.active
          ? Button(h, {
              label: "Archive",
              size: "sm",
              variant: "ghost",
              icon: "trash"
            }).on("click", ProductPageMessage.ClickedArchive())
          : undefined
      ),
      Option.match(model.notice, {
        onNone: () => undefined,
        onSome: (notice) => h.p.class("ds-notice").attr("role", "status").children(notice)
      }),
      Option.match(model.failure, {
        onNone: () => undefined,
        onSome: (failure) => FailureBlock(h, failure)
      }),
      h.div.class("stack").children(
        Section(h, {
          title: "Product details",
          children: h.div.class("ds-form").children(
            TextField(h, {
              name: "product-name",
              label: "Name",
              value: model.name,
              required: true,
              onInput: (value) => ProductPageMessage.UpdatedName({ value })
            }),
            TextField(h, {
              name: "product-description",
              label: "Description",
              value: model.description,
              optional: true,
              maxLength: 2000,
              placeholder: "What the shopper gets",
              onInput: (value) => ProductPageMessage.UpdatedDescription({ value })
            }),
            TextField(h, {
              name: "product-image",
              label: "Image URL",
              value: model.imageUrl,
              optional: true,
              type: "url",
              inputMode: "url",
              placeholder: "https://example.com/product.png",
              onInput: (value) => ProductPageMessage.UpdatedImageUrl({ value })
            }),
            h.div.class("ds-form-actions").children(
              Button(h, {
                label: "Save product",
                variant: "primary",
                loading: model.saving
              }).on("click", ProductPageMessage.SubmittedSave())
            )
          )
        }),
        Section(h, {
          title: "Prices",
          children: h.div.class("stack").children(
            model.prices.length === 0
              ? h.p.class("ds-hint").children("No prices yet. Add the first one below.")
              : model.prices.map((price) => PriceCard(h, model, price, editing === price.id)),
            h.div.class("price-editor").children(
              h.p.class("ds-label").children("Add a price"),
              Segmented(h, {
                label: "Billing",
                value: model.kind,
                segments: [
                  { value: "one_time", label: "One-time" },
                  { value: "month", label: "Monthly" },
                  { value: "year", label: "Yearly" }
                ],
                onPick: (value) => ProductPageMessage.PickedKind({ value })
              }),
              CurrencyRows(h, {
                rows: model.draftRows,
                onCurrency: (index, value) => ProductPageMessage.PickedDraftCurrency({ index, value }),
                onAmount: (index, value) => ProductPageMessage.UpdatedDraftAmount({ index, value }),
                onAdd: () => ProductPageMessage.AddedDraftRow(),
                onRemove: (index) => ProductPageMessage.RemovedDraftRow({ index })
              }),
              Switch(h, {
                key: "draft-convert",
                props: {
                  label: "Convert for other currencies",
                  checked: model.draftConvert,
                  name: "draft-convert"
                },
                onEmit: {
                  Toggled: ({ checked }) => ProductPageMessage.ToggledDraftConvert({ checked })
                }
              }),
              h.p.class("ds-hint").children(
                "The first currency is the main currency. Shoppers in another currency pay its converted amount unless you set one."
              ),
              Option.match(model.draftProblem, {
                onNone: () => undefined,
                onSome: (problem) => h.p.class("ds-error").children(problem)
              }),
              h.div.class("ds-form-actions").children(
                Button(h, { label: "Add price", variant: "primary", icon: "plus" }).on(
                  "click",
                  ProductPageMessage.SubmittedPrice()
                )
              )
            )
          )
        })
      )
    )
  }
})

const paymentPageUrl = (id: ProductId): string =>
  typeof window === "undefined" ? `/p/${id}` : `${window.location.origin}/p/${id}`

const CurrencyRows = (
  h: Html.H<ProductPageMessage>,
  options: {
    readonly rows: ReadonlyArray<DraftRow>
    readonly onCurrency: (index: number, value: string) => ProductPageMessage
    readonly onAmount: (index: number, value: string) => ProductPageMessage
    readonly onAdd: () => ProductPageMessage
    readonly onRemove: (index: number) => ProductPageMessage
  }
) =>
  h.div.class("currency-rows").children(
    options.rows.map((row, index) =>
      h.div.key(`${index}-${row.currency}`).class("currency-row").children(
        SelectField(h, {
          key: `currency-${index}`,
          props: {
            name: `currency-${index}`,
            label: "Currency",
            value: row.currency,
            placeholder: "Currency",
            hint: "",
            invalid: "",
            compact: true,
            disabled: false,
            hideLabel: true,
            items: currencyItems
          },
          onEmit: ({ value }) => options.onCurrency(index, value)
        }),
        MoneyField(h, {
          name: `amount-${index}`,
          label: "Amount",
          currency: row.currency,
          value: row.amount,
          onInput: (value) => options.onAmount(index, value)
        }),
        IconButton(h, {
          icon: "close",
          label: `Remove ${row.currency}`,
          size: "sm",
          variant: "ghost"
        }).on("click", options.onRemove(index))
      )
    ),
    h.div.class("ds-form-actions").children(
      Button(h, { label: "Add currency", size: "sm", variant: "soft", icon: "plus" }).on(
        "click",
        options.onAdd()
      )
    )
  )

const PriceCard = (
  h: Html.H<ProductPageMessage>,
  model: { readonly editRows: ReadonlyArray<DraftRow>; readonly editConvert: boolean; readonly editProblem: Option.Option<string>; readonly saving: boolean },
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
      h.span.class("ds-inline-meta").children(
        price.convertOtherCurrencies ? "Converts other currencies" : "Set currencies only"
      ),
      editing
        ? undefined
        : Button(h, {
            label: "Edit",
            size: "sm",
            variant: "ghost"
          }).on("click", ProductPageMessage.StartedEditPrice({ id: price.id }))
    ),
    editing
      ? h.div.class("price-editor").children(
          CurrencyRows(h, {
            rows: model.editRows,
            onCurrency: (index, value) => ProductPageMessage.PickedEditCurrency({ index, value }),
            onAmount: (index, value) => ProductPageMessage.UpdatedEditAmount({ index, value }),
            onAdd: () => ProductPageMessage.AddedEditRow(),
            onRemove: (index) => ProductPageMessage.RemovedEditRow({ index })
          }),
          Switch(h, {
            key: `convert-${price.id}`,
            props: {
              label: "Convert for other currencies",
              checked: model.editConvert,
              name: `convert-${price.id}`
            },
            onEmit: {
              Toggled: ({ checked }) => ProductPageMessage.ToggledEditConvert({ checked })
            }
          }),
          Option.match(model.editProblem, {
            onNone: () => undefined,
            onSome: (problem) => h.p.class("ds-error").children(problem)
          }),
          h.div.class("ds-form-actions").children(
            Button(h, {
              label: "Save price",
              variant: "primary",
              loading: model.saving
            }).on("click", ProductPageMessage.SubmittedSavePrice()),
            Button(h, {
              label: "Cancel",
              variant: "ghost"
            }).on("click", ProductPageMessage.CancelledEditPrice())
          )
        )
      : undefined
  )

export class LoadProduct extends Command.Service<LoadProduct>()("dashboard/LoadProduct", {
  args: { id: ProductId },
  success: ProductPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        Effect.gen(function*() {
          const product = yield* zepay.products.get(id)
          const prices = yield* zepay.products.listPrices(id, { limit: 100 })
          return { product, prices: prices.data }
        }).pipe(
          Effect.match({
            onSuccess: ({ product, prices }) => ProductPageMessage.LoadedProduct({ product, prices }),
            onFailure: (failure) => ProductPageMessage.FailedLoad({ failure })
          })
        )
    })
  )
}

export class SaveProduct extends Command.Service<SaveProduct>()("dashboard/SaveProduct", {
  args: { id: ProductId, request: ProductUpdateRequest },
  success: ProductPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id, request }) =>
        zepay.products.update(id, request).pipe(
          Effect.match({
            onSuccess: (product) => ProductPageMessage.SavedProduct({ product }),
            onFailure: (failure) => ProductPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class ArchiveProduct extends Command.Service<ArchiveProduct>()("dashboard/ArchiveProduct", {
  args: { id: ProductId },
  success: ProductPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id }) =>
        zepay.products.remove(id).pipe(
          Effect.match({
            onSuccess: (product) => ProductPageMessage.ArchivedProduct({ product }),
            onFailure: (failure) => ProductPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

export class CreatePrice extends Command.Service<CreatePrice>()("dashboard/CreatePrice", {
  args: { id: ProductId, request: PriceCreateRequest },
  success: ProductPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id, request }) =>
        zepay.products.createPrice(id, request).pipe(
          Effect.match({
            onSuccess: (price) => ProductPageMessage.AddedPrice({ price }),
            onFailure: (failure) => ProductPageMessage.FailedAction({ failure })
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
  success: ProductPageMessage
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return ({ id, convertOtherCurrencies, currencyPrices }) =>
        Effect.gen(function*() {
          yield* zepay.prices.update(id, { convertOtherCurrencies })
          return yield* zepay.prices.replaceCurrencyPrices(id, { currencyPrices })
        }).pipe(
          Effect.match({
            onSuccess: (price) => ProductPageMessage.SavedPrice({ price }),
            onFailure: (failure) => ProductPageMessage.FailedAction({ failure })
          })
        )
    })
  )
}

const commandLayers = Layer.mergeAll(
  LoadProduct.layer,
  SaveProduct.layer,
  ArchiveProduct.layer,
  CreatePrice.layer,
  SavePrice.layer
)

export const ProductPage = ProductPageNoDeps.pipe(Component.provide(commandLayers))

export type { DraftRow }
