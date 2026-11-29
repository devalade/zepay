// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { DateTime, Effect, Schema } from "effect"
import { presetRange, isoDay } from "../src/date.ts"
import { CopyToClipboard, IdChip, IdChipMessage } from "../src/id.ts"
import { Drawer } from "../src/overlays.ts"

it.effect("copies an id and shows the confirmation toast", () =>
  Effect.gen(function*() {
    const value = "pay_01J00000000000000000000001"
    const s = yield* HtmlScene.make(IdChip, { value, href: "" })
    s.expect(Locator.text("…000001")).toExist()
    s.click(HtmlLocator.role("button", { name: `Copy ${value}` }))
      .expectExact(CopyToClipboard.make({ text: value }))
      .resolve(CopyToClipboard, IdChipMessage.CopiedId())
    s.expect(Locator.text("Copied id")).toExist()
  }))

const DrawerMessage = UiSchema.TaggedEnum({
  OpenedDrawer: {},
  ClosedDrawer: {},
  SettledDrawer: {}
})

type DrawerMessage = typeof DrawerMessage.Type

const DrawerHarness = Html.component({
  name: "DrawerHarness",
  model: Schema.Struct({ open: Schema.Boolean }),
  message: DrawerMessage
}).make({
  init: () => ({ open: true }),
  update: ($, message) =>
    DrawerMessage.match(message, {
      OpenedDrawer: () => $.evolve({ open: true }),
      ClosedDrawer: () => $.evolve({ open: false }),
      SettledDrawer: () => $.model
    }),
  view: (h, model) =>
    Drawer(h, {
      open: model.open,
      title: "Product details",
      subtitle: "Saved in the console",
      onOpen: () => DrawerMessage.OpenedDrawer(),
      onClose: () => DrawerMessage.ClosedDrawer(),
      onSettled: () => DrawerMessage.SettledDrawer(),
      body: h.p.class("ds-hint").children("The body scrolls."),
      footer: h.button.class("ds-btn ds-btn-primary").attr("type", "button").on("click", DrawerMessage.ClosedDrawer()).children("Save")
    })
})

it.effect("opens a sheet with a title, a body and a closing footer", () =>
  Effect.gen(function*() {
    const s = yield* HtmlScene.make(DrawerHarness, {})
    s.expect(Locator.text("Product details")).toExist()
      .expect(Locator.text("The body scrolls.")).toExist()
      .click(HtmlLocator.role("button", { name: "Save" }))
      .expect(Locator.text("Product details")).toBeAbsent()
  }))

it.effect("computes each range preset from a fixed day", () =>
  Effect.gen(function*() {
    yield* Effect.void
    const today = DateTime.makeUnsafe("2026-11-26T00:00:00Z")
    const expectRange = (preset: "today" | "7d" | "30d" | "this-month", start: string, end: string) => {
      const range = presetRange(preset, today)
      if (isoDay(range.start) !== start || isoDay(range.end) !== end) {
        throw new Error(`${preset}: expected ${start}…${end}, got ${isoDay(range.start)}…${isoDay(range.end)}`)
      }
    }
    expectRange("today", "2026-11-26", "2026-11-26")
    expectRange("7d", "2026-11-20", "2026-11-26")
    expectRange("30d", "2026-10-28", "2026-11-26")
    expectRange("this-month", "2026-11-01", "2026-11-26")
  }))
