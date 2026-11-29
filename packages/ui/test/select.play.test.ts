// @vitest-environment happy-dom
import { HtmlLocator, HtmlPlay } from "@effect/ui/html/testing"
import { Locator, TestHost } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { DateRangePicker, isoDay, presetRange, startOfToday } from "../src/date.ts"
import { SelectField } from "../src/selects.ts"

const statuses = [
  { value: "succeeded", label: "Succeeded" },
  { value: "failed", label: "Failed" },
  { value: "canceled", label: "Canceled" }
]

const props = {
  name: "status",
  label: "Status",
  value: "succeeded",
  placeholder: "Any status",
  hint: "",
  invalid: "",
  compact: false,
  disabled: false,
  hideLabel: false,
  items: statuses
}

const trigger = HtmlLocator.role("combobox", { name: "Status" })

it.effect("opens, moves with the arrows and picks with Enter", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(SelectField, props)
    yield* play.click(trigger)
    const list = HtmlLocator.role("listbox")
    yield* play.expect(list).toExist()
    yield* play.keydown(list, "ArrowDown")
    yield* play.keydown(list, "Enter")
    yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent()
    const picked = play.root.emitted.find((event) => event._tag === "Picked")
    if (picked === undefined || picked._tag !== "Picked") {
      throw new Error("picking did not emit")
    }
  }).pipe(Effect.provide(TestHost.layer())))

it.effect("closes on Escape without picking", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(SelectField, props)
    yield* play.click(trigger)
    yield* play.keydown(trigger, "Escape")
    yield* play.expect(HtmlLocator.role("listbox")).toBeAbsent()
    if (play.root.emitted.length > 0) {
      throw new Error("Escape must not pick an option")
    }
  }).pipe(Effect.provide(TestHost.layer())))

it.effect("selects by typeahead and Enter", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(SelectField, props)
    yield* play.click(trigger)
    const list = HtmlLocator.role("listbox")
    yield* play.keydown(list, "c")
    yield* play.keydown(list, "Enter")
    const picked = play.root.emitted.find((event) => event._tag === "Picked")
    if (picked === undefined || picked._tag !== "Picked" || picked.value !== "canceled") {
      throw new Error("typeahead did not pick canceled")
    }
  }).pipe(Effect.provide(TestHost.layer())))

it.effect("picks a 7d preset from the open calendar", () =>
  Effect.gen(function*() {
    const play = yield* HtmlPlay.make(DateRangePicker, {
      label: "Created",
      from: "",
      to: "",
      hint: "",
      compact: false,
      hideLabel: false
    })
    yield* play.click(Locator.text("Any date"))
    yield* play.click(Locator.text("7d"))
    const range = presetRange("7d", startOfToday())
    const picked = play.root.emitted.find((event) => event._tag === "Picked")
    if (
      picked === undefined ||
      picked._tag !== "Picked" ||
      picked.from !== isoDay(range.start) ||
      picked.to !== isoDay(range.end)
    ) {
      throw new Error("the preset did not emit its range")
    }
  }).pipe(Effect.provide(TestHost.layer())))
