import { act, cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { Rehearsal } from "../src/landing/Rehearsal.tsx"
import { firstSale, saleAfter, sales } from "../src/landing/route.ts"
import { Routing } from "../src/landing/Routing.tsx"

/** Always in view, as when a visitor looks at the drawing. */
class InView {
  constructor(private readonly tell: (entries: ReadonlyArray<{ readonly intersectionRatio: number }>) => void) {}
  observe() {
    this.tell([{ intersectionRatio: 1 }])
  }
  disconnect() {
    return undefined
  }
}

const tickMs = 200

/** The page is drawn again between ticks, as in a browser. */
const pass = async (ms: number) => {
  for (let at = 0; at < ms; at += tickMs) {
    await act(() => vi.advanceTimersByTimeAsync(tickMs))
  }
}

/** Every ending shown over a while, once each time it is reached. */
const endingsIn = async (ms: number, ending: RegExp): Promise<ReadonlyArray<string>> => {
  const seen: Array<string> = []
  let last = ""
  for (let at = 0; at < ms; at += tickMs) {
    await pass(tickMs)
    const text = screen.queryByText(ending)?.textContent ?? ""
    if (text !== "" && text !== last) {
      seen.push(text)
    }
    last = text
  }
  return seen
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("IntersectionObserver", InView)
  vi.stubGlobal("matchMedia", () => ({ matches: false }))
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the hero", () => {
  it("plays its scenarios over and over", async () => {
    render(<Rehearsal />)
    const endings = await endingsIn(60_000, /^Paid with/u)
    const [shown, ...played] = endings
    expect(shown).toBe("Paid with KkiaPay.")
    expect(played.slice(0, 6)).toEqual([
      "Paid with KkiaPay.",
      "Paid with FedaPay.",
      "Paid with FeexPay.",
      "Paid with KkiaPay.",
      "Paid with FedaPay.",
      "Paid with FeexPay."
    ])
  })

  it("plays the visitor's own choice, waits, then goes on", async () => {
    render(<Rehearsal />)
    await pass(tickMs)
    act(() => screen.getByRole("switch", { name: "KkiaPay is working" }).click())
    await pass(7000)
    expect(screen.getByText("Paid with FeexPay.")).toBeTruthy()
    await pass(4000)
    expect(screen.getByText("Paid with FeexPay.")).toBeTruthy()
    expect((await endingsIn(20_000, /^Paid with/u)).at(1)).toBe("Paid with KkiaPay.")
  })

  it("stops when it is paused", async () => {
    render(<Rehearsal />)
    act(() => screen.getByRole("button", { name: "Pause the animation" }).click())
    expect(await endingsIn(20_000, /^Paid with/u)).toEqual(["Paid with KkiaPay."])
  })
})

describe("the sorter", () => {
  it("goes through every payment and back to the first", () => {
    const round = sales.reduce((sale) => saleAfter(sale), firstSale)
    expect(round).toBe(firstSale)
  })

  it("keeps sending payments, and picks another provider the next time round", async () => {
    render(<Routing />)
    const endings = await endingsIn(60_000, /^Sent to/u)
    expect(endings.slice(0, 6)).toEqual(["Sent to Adyen.", "Sent to PayPlus Africa.", "Sent to Flutterwave.", "Sent to pawaPay.", expect.stringMatching(/^Sent to (?!Adyen)/u), "Sent to FedaPay."])
  })
})
