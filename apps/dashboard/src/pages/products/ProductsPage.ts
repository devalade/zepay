import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Option, Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, EmptyState, Icon, IdChip, RelativeTime, Section, TabBar } from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import type { Product } from "@zepay/domain"
import { ProductId } from "@zepay/domain"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { ListProducts } from "#queries/products"
import { AppRoute, ProductsRoute, newProductRoute, productRoute } from "../../routes.ts"
import type { ProductTab, ProductsRouteValue } from "../../routes.ts"
import { ProductSheet } from "./ProductSheet.ts"

type TabValue = ProductTab

export const ProductsPageMessage = UiSchema.TaggedEnum({
  PickedTab: { value: Schema.String }
})

const tabOf = (value: string): TabValue => (value === "archived" ? "archived" : "active")

const patch = (route: ProductsRouteValue, tab: TabValue) =>
  Router.patchSearch(AppRoute, route, {
    tab: tab === "active" ? undefined : tab
  }).pipe(Command.asNoop)

const stateOf = (product: Product) => (product.active ? "Active" : "Archived")

export const ProductsPageNoDeps = Html.component({
  name: "ProductsPage",
  props: Schema.Struct({
    route: ProductsRoute,
    sheet: Schema.Option(ProductId),
    creating: Schema.Boolean
  }),
  model: Schema.Struct({}),
  message: ProductsPageMessage,
  queries: {
    products: { query: ListProducts, args: () => ({ limit: 100 }) }
  }
}).make({
  init: () => ({}),
  update: ($, message) =>
    ProductsPageMessage.match(message, {
      PickedTab: ({ value }) => $.run(patch($.props.route, tabOf(value)))
    }),
  head: () => [Head.title("Products")],
  view: (h) => {
    const activeTab: TabValue = h.props.route.search.tab === "archived" ? "archived" : "active"
    const tab = activeTab === "archived" ? "archived" : undefined
    const sheetOpen = h.props.creating || Option.isSome(h.props.sheet)
    return h.div.class("page").children(
      AsyncResult.matchWithError(h.queries.products, {
        onInitial: () => LoadingBlock(h, "Loading products…"),
        onError: (error) => FailureBlock(h, error),
        onDefect: (defect) => DefectBlock(h, defect),
        onSuccess: ({ value: page }) => {
          const active = page.data.filter((product) => product.active)
          const archived = page.data.filter((product) => !product.active)
          const rows = activeTab === "active" ? active : archived
          const items: ReadonlyArray<TabItem<TabValue>> = [
            { value: "active", label: "Active", count: active.length },
            { value: "archived", label: "Archived", count: archived.length }
          ]
          return h.div.children(
            h.div.class("stack").children(
              h.div.class("list-bar").children(
                TabBar(h, {
                  label: "Product state",
                  value: activeTab,
                  items,
                  onPick: (value) => ProductsPageMessage.PickedTab({ value })
                }),
                h.a
                  .class("ds-btn ds-btn-sm ds-btn-primary")
                  .attr("href", AppRoute.print(newProductRoute(tab)))
                  .children(Icon(h, { name: "plus", size: 16 }), "New product")
              ),
              Section(h, {
                title: activeTab === "active" ? "Active products" : "Archived products",
                flush: true,
                children:
                  rows.length === 0
                    ? activeTab === "active"
                      ? EmptyState(h, {
                          title: "No active products",
                          hint: "Create a product to start selling it.",
                          icon: "money",
                          action: h.a
                            .class("ds-btn ds-btn-sm ds-btn-secondary")
                            .attr("href", AppRoute.print(newProductRoute(tab)))
                            .children("Create a product")
                        })
                      : EmptyState(h, {
                          title: "No archived products",
                          hint: "A product you archive appears here.",
                          icon: "money"
                        })
                    : h.table.class("ds-table").children(
                        h.thead.children(
                          h.tr.children(
                            h.th.children("Product"),
                            h.th.children("State"),
                            h.th.children("Updated")
                          )
                        ),
                        h.tbody.children(
                          rows.map((product) =>
                            h.tr.key(product.id).class("is-clickable").children(
                              h.td.children(
                                h.div.class("ds-cell-stack").children(
                                  h.span.class("ds-cell-title").children(
                                    h.a
                                      .class("row-link")
                                      .attr("href", AppRoute.print(productRoute(product.id, tab)))
                                      .attr("aria-label", `Edit ${product.name}`)
                                      .children(product.name)
                                  ),
                                  h.span.class("ds-cell-meta").children(
                                    IdChip(h, {
                                      key: product.id,
                                      props: { value: product.id, href: "" }
                                    })
                                  )
                                )
                              ),
                              h.td.children(
                                Badge(h, stateOf(product), product.active ? "ok" : "neutral")
                              ),
                              h.td.children(RelativeTime(h, product.updatedAt))
                            )
                          )
                        )
                      )
              })
            ),
            sheetOpen
              ? ProductSheet(h, {
                  key: h.props.creating ? "new-product" : `product-${Option.getOrUndefined(h.props.sheet) ?? ""}`,
                  props: {
                    productId: h.props.sheet,
                    creating: h.props.creating,
                    tab: Option.fromUndefinedOr(h.props.route.search.tab)
                  }
                })
              : undefined
          )
        }
      })
    )
  }
})

export const ProductsPage = ProductsPageNoDeps.pipe(Component.provide([ListProducts.layer]))
