// @vitest-environment happy-dom
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing"
import { Locator } from "@effect/ui/testing"
import { it } from "@effect/vitest"
import { DateTime, Effect } from "effect"
import { presetRange, isoDay } from "../src/date.ts"
import { CopyToClipboard, IdChip, IdChipMessage } from "../src/id.ts"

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
