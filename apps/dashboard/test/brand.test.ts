import { describe, expect, it } from "vitest"
import { definitions } from "@zepay/connectors"
import { mobileMoneyProviders } from "@zepay/domain"
import { brandMarkOf } from "@zepay/ui"

describe("brand marks", () => {
  it("resolves every provider kind to official artwork, or the simulator's glyph", () => {
    for (const definition of definitions) {
      const mark = brandMarkOf(definition.logo, definition.label)
      if (definition.kind === "simulator") {
        expect(mark._tag).toBe("icon")
        continue
      }
      expect(mark._tag, `${definition.kind} has no artwork`).toBe("image")
    }
  })

  it("resolves every mobile money network to artwork or a lettered tile", () => {
    for (const network of mobileMoneyProviders) {
      const mark = brandMarkOf(network, network)
      expect(mark._tag === "image" || mark._tag === "letter", `${network} has no mark`).toBe(true)
      if (mark._tag === "letter") {
        expect(mark.letter).toBe(network.charAt(0).toUpperCase())
      }
    }
  })

  it("never draws a mark for an unknown brand", () => {
    expect(brandMarkOf("unlisted", "Unlisted")).toEqual({ _tag: "letter", letter: "U" })
  })
})
