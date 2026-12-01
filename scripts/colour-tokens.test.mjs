import assert from "node:assert/strict"
import path from "node:path"
import { describe, it } from "node:test"
import { colourLiterals, scan } from "./colour-tokens.mjs"

await describe("colour tokens", async () => {
  await it("finds a hex, rgb and hsl literal in a declaration", () => {
    const css = `.card {
      color: #123456;
      background: rgb(20 26 36 / 8%);
      border-color: hsl(210 60% 40%);
    }`
    assert.deepEqual(colourLiterals(css), ["#123456", "rgb(", "hsl("])
  })

  await it("ignores tokens, colour-mix and keywords", () => {
    const css = `.card {
      color: var(--ink);
      background: color-mix(in srgb, var(--accent) 20%, transparent);
      border-color: transparent;
      outline-color: currentcolor;
    }`
    assert.deepEqual(colourLiterals(css), [])
  })

  await it("does not mistake an id selector for a colour", () => {
    assert.deepEqual(colourLiterals("#add-provider { color: var(--accent); }"), [])
  })

  await it("leaves no colour literal outside tokens.css", async () => {
    assert.deepEqual(await scan(path.join(import.meta.dirname, "..")), [])
  })
})
