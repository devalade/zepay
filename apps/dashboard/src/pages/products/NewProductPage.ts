import { ProductCreateRequest } from "@zepay/api-spec"
import { ProductId } from "@zepay/domain"
import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Effect, Option, Schema } from "effect"
import { Button, Section, TextField } from "@zepay/ui"
import { FailureBlock } from "#components/FailureBlock"
import { ProductsTag } from "#domain/tags"
import { Zepay, ZepayFailure } from "#sdk/Zepay"
import { AppRoute, productsRoute, productRoute } from "../../routes.ts"

interface ProductDraft {
  readonly name: string
  description?: string
  imageUrl?: string
}

export const NewProductMessage = UiSchema.TaggedEnum({
  UpdatedName: { value: Schema.String },
  UpdatedDescription: { value: Schema.String },
  UpdatedImageUrl: { value: Schema.String },
  SubmittedProduct: {},
  CreatedProduct: { id: ProductId },
  FailedProduct: { failure: ZepayFailure }
})

export class CreateProduct extends Command.Service<CreateProduct>()("dashboard/CreateProduct", {
  args: ProductCreateRequest,
  success: NewProductMessage,
  invalidates: () => [ProductsTag]
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const zepay = yield* Zepay
      return (request) =>
        zepay.products.create(request).pipe(
          Effect.match({
            onSuccess: (product) => NewProductMessage.CreatedProduct({ id: product.id }),
            onFailure: (failure) => NewProductMessage.FailedProduct({ failure })
          })
        )
    })
  )
}

export const NewProductPageNoDeps = Html.component({
  name: "NewProductPage",
  model: Schema.Struct({
    name: Schema.String,
    description: Schema.String,
    imageUrl: Schema.String,
    submitting: Schema.Boolean,
    failure: Schema.Option(ZepayFailure),
    nameProblem: Schema.Option(Schema.String)
  }),
  message: NewProductMessage
}).make({
  init: () => ({
    name: "",
    description: "",
    imageUrl: "",
    submitting: false,
    failure: Option.none(),
    nameProblem: Option.none()
  }),
  update: ($, message) =>
    NewProductMessage.match(message, {
      UpdatedName: ({ value }) => $.set({ ...$.model, name: value, nameProblem: Option.none() }),
      UpdatedDescription: ({ value }) => $.set({ ...$.model, description: value }),
      UpdatedImageUrl: ({ value }) => $.set({ ...$.model, imageUrl: value }),
      SubmittedProduct: () => {
        const name = $.model.name.trim()
        if (name.length === 0) {
          return $.set({ ...$.model, nameProblem: Option.some("Give the product a name.") })
        }
        const description = $.model.description.trim()
        const imageUrl = $.model.imageUrl.trim()
        const request: ProductDraft = { name }
        if (description !== "") {
          request.description = description
        }
        if (imageUrl !== "") {
          request.imageUrl = imageUrl
        }
        return $.set({ ...$.model, submitting: true, failure: Option.none() }).run(
          CreateProduct.make(request)
        )
      },
      CreatedProduct: ({ id }) =>
        $.set({ ...$.model, submitting: false }).run(
          Router.push(AppRoute, productRoute(id)).pipe(Command.asNoop)
        ),
      FailedProduct: ({ failure }) =>
        $.set({ ...$.model, submitting: false, failure: Option.some(failure) })
    }),
  head: () => [Head.title("New product")],
  view: (h, model) =>
    h.div.class("page").children(
      h.div.class("page-actions").children(
        h.a
          .class("ds-btn ds-btn-sm ds-btn-ghost")
          .attr("href", AppRoute.print(productsRoute))
          .children("All products")
      ),
      Option.match(model.failure, {
        onNone: () => undefined,
        onSome: (failure) => FailureBlock(h, failure)
      }),
      Section(h, {
        title: "Product details",
        children: h.div.class("ds-form").children(
          Option.isSome(model.nameProblem)
            ? TextField(h, {
                name: "product-name",
                label: "Name",
                value: model.name,
                required: true,
                placeholder: "Ledger",
                invalid: model.nameProblem.value,
                onInput: (value) => NewProductMessage.UpdatedName({ value })
              })
            : TextField(h, {
                name: "product-name",
                label: "Name",
                value: model.name,
                required: true,
                placeholder: "Ledger",
                onInput: (value) => NewProductMessage.UpdatedName({ value })
              }),
          TextField(h, {
            name: "product-description",
            label: "Description",
            value: model.description,
            optional: true,
            placeholder: "What the shopper gets",
            maxLength: 2000,
            onInput: (value) => NewProductMessage.UpdatedDescription({ value })
          }),
          TextField(h, {
            name: "product-image",
            label: "Image URL",
            value: model.imageUrl,
            optional: true,
            type: "url",
            inputMode: "url",
            placeholder: "https://example.com/product.png",
            onInput: (value) => NewProductMessage.UpdatedImageUrl({ value })
          }),
          h.div.class("ds-form-actions").children(
            h.a
              .class("ds-btn ds-btn-secondary")
              .attr("href", AppRoute.print(productsRoute))
              .children("Cancel"),
            Button(h, {
              label: "Create product",
              variant: "primary",
              loading: model.submitting
            }).on("click", NewProductMessage.SubmittedProduct())
          )
        )
      })
    )
})

export const NewProductPage = NewProductPageNoDeps.pipe(Component.provide([CreateProduct.layer]))
