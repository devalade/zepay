import { expect, it } from "@effect/vitest"
import { AppRoute, navGroups } from "../src/routes.ts"

// Routes that are reached from a record or a page, never from the rail.
const detailRoutes = new Set([
  "NewProduct",
  "Product",
  "Payment",
  "Subscription",
  "Refund",
  "DesignSystem",
  "NotFound"
])

const consoleRoutes = Object.keys(AppRoute.cases).filter((tag) => !detailRoutes.has(tag))

const groupedMatches = navGroups.flatMap((group) => group.items.map((item) => item.match))

it("puts every console route in exactly one group", () => {
  for (const route of consoleRoutes) {
    const groups = navGroups.filter((group) => group.items.some((item) => item.match === route))
    expect(groups).toHaveLength(1)
  }
  expect(groupedMatches).toHaveLength(consoleRoutes.length)
})

it("groups the rail from Overview to Settings", () => {
  expect(navGroups.map((group) => group.title)).toEqual([
    undefined,
    "Sell",
    "Payments",
    "Operations",
    "Developers",
    undefined
  ])
})
