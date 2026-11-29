import { Command, Component, Head, Router, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import { AsyncResult } from "effect/reactivity"
import { Badge, EmptyState, Icon, IdChip, RelativeTime, Section, TabBar } from "@zepay/ui"
import type { TabItem } from "@zepay/ui"
import type { Product } from "@zepay/domain"
import { DefectBlock, FailureBlock, LoadingBlock } from "#components/FailureBlock"
import { ListProducts } from "#queries/products"
import { AppRoute, ProductsRoute, newProductRoute, productRoute } from "../../routes.ts"
import type { ProductsRouteValue } from "../../routes.ts"

type TabValue = "active" | "archived"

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
  props: Schema.Struct({ route: ProductsRoute }),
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
          return h.div.class("stack").children(
            h.div.class("list-bar").children(
              TabBar(h, {
                label: "Product state",
                value: activeTab,
                items,
                onPick: (value) => ProductsPageMessage.PickedTab({ value })
              }),
              h.a
                .class("ds-btn ds-btn-sm ds-btn-primary")
                .attr("href", AppRoute.print(newProductRoute))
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
                          .attr("href", AppRoute.print(newProductRoute))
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
                          h.tr.key(product.id).children(
                            h.td.children(
                              h.div.class("ds-cell-stack").children(
                                h.span.class("ds-cell-title").children(
                                  h.a
                                    .attr("href", AppRoute.print(productRoute(product.id)))
                                    .children(product.name)
                                ),
                                h.span.class("ds-cell-meta").children(
                                  IdChip(h, {
                                    key: product.id,
                                    props: {
                                      value: product.id,
                                      href: AppRoute.print(productRoute(product.id))
                                    }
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
          )
        }
      })
    )
  }
})

export const ProductsPage = ProductsPageNoDeps.pipe(Component.provide([ListProducts.layer]))
