import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { definitions } from "@zepay/connectors"
import { closedBreaker, CountryCode, RoutingCapabilities, supportsPayment } from "@zepay/core"
import { ConnectorAccountId } from "@zepay/domain"
import { Schema } from "effect"
import { afterEach, describe, expect, it, vi } from "vitest"
import { render as renderPage } from "../src/landing/render.tsx"
import { bayOf, dock, firstSale, lengthOf, poseAt, providers, runOf, sales, takerOf, verdictOf } from "../src/landing/route.ts"
import type { Run } from "../src/landing/route.ts"
import { Routing } from "../src/landing/Routing.tsx"

const real = definitions.filter(({ kind }) => kind !== "simulator")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

describe("who can take a payment", () => {
  it("shows the providers Zepay has, by their own names", () => {
    expect(providers).toEqual(real.map(({ kind, label, logo }) => ({ kind, name: label, brand: logo })))
  })

  it.each(sales)("leaves out exactly those that cannot take $name in $currency", ({ method, currency, country, takers }) => {
    const need = { method, currency, country: Schema.decodeSync(CountryCode)(country), captureMode: "automatic" } as const
    const able = real.filter(({ capabilities }) =>
      supportsPayment({ connectorAccountId, enabled: true, capabilities: Schema.decodeSync(RoutingCapabilities)(capabilities), breaker: closedBreaker }, need)
    )
    expect(takers.toSorted()).toEqual(able.map(({ kind }) => kind).toSorted())
  })

  it("favours nobody: each new payment goes to another one that can take it", () => {
    for (const sale of sales) {
      expect(new Set(sale.takers.map((_, turn) => takerOf(sale, turn)))).toEqual(new Set(sale.takers))
      expect(takerOf(sale, sale.takers.length)).toBe(sale.takers[0])
    }
  })
})

describe("a payment on its way", () => {
  it.each(sales)("ends at an open shutter, for $name in $currency", (sale) => {
    const run = runOf(sale, 0)
    const index = providers.findIndex(({ kind }) => kind === run.taker)
    const end = poseAt(run, lengthOf(run))
    expect(end.arrived).toBe(true)
    expect(end.lift).toEqual(bayOf(index))
    expect(end.parcel).toMatchObject(bayOf(index))
    expect(end.parcel.out).toBeLessThan(0)
    expect(end.open).toEqual(providers.map(({ kind }) => (sale.takers.includes(kind) && kind !== run.fallen ? 1 : 0)))
  })

  it("never jumps, even when another payment cuts in", () => {
    const first = runOf(firstSale, 0)
    for (const cut of [0, 700, 1500, 2300, lengthOf(first)]) {
      const before = { sale: first.sale, pose: poseAt(first, cut) }
      for (const sale of sales) {
        const next = runOf(sale, 0, before)
        expect(poseAt(next, 0).lift).toEqual(before.pose.lift)
        expect(poseAt(next, 0).open).toEqual(before.pose.open)
        for (let ms = 0; ms < lengthOf(next); ms += 16) {
          const [now, then] = [poseAt(next, ms), poseAt(next, ms + 16)]
          expect(Math.abs(then.lift.along - now.lift.along)).toBeLessThan(12)
          expect(Math.abs(then.parcel.along - now.parcel.along)).toBeLessThan(12)
          expect(Math.abs(then.parcel.out - now.parcel.out)).toBeLessThan(12)
        }
      }
    }
  })

  it("waits for the lift to be back before it leaves the belt", () => {
    const far: Run = runOf(firstSale, 0, { sale: firstSale, pose: { ...poseAt(runOf(firstSale, 0), 0), lift: bayOf(0) } })
    for (let ms = 0; ms < lengthOf(far); ms += 16) {
      const pose = poseAt(far, ms)
      if (!pose.loaded && pose.parcel.out < 64) {
        expect(pose.lift.along).toBeCloseTo(dock, 3)
      }
    }
  })

  it.each(sales.filter(({ stumbles }) => stumbles))("moves from a provider that is down to one that can take it, for $currency", (sale) => {
    for (const turn of sale.takers.keys()) {
      const run = runOf(sale, turn)
      const fallen = providers.findIndex(({ kind }) => kind === run.fallen)
      expect(sale.takers).toContain(run.fallen)
      expect(run.fallen).not.toBe(run.taker)
      const poses = Array.from({ length: Math.ceil(lengthOf(run) / 16) }, (_, frame) => poseAt(run, frame * 16))
      const atFall = poses.find(({ fell }) => fell)
      expect(atFall?.lift).toEqual(bayOf(fallen))
      expect(atFall?.open[fallen]).toBeGreaterThan(0.9)
      expect(atFall?.arrived).toBe(false)
      expect(poseAt(run, lengthOf(run)).open[fallen]).toBe(0)
    }
  })

  it("says where it went", () => {
    const run = runOf(firstSale, 0)
    expect(verdictOf(run, 0)).toEqual({ lead: "Card, EUR 48.", rest: "Who can take it?" })
    expect(verdictOf(run, 2000)).toEqual({ lead: "4 of 10 can take it.", rest: "Zepay picks one." })
    expect(verdictOf(run, lengthOf(run))).toEqual({ lead: "Sent to Adyen.", rest: "3 others could take it too." })
  })
})

describe("the section", () => {
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it("answers a choice, and sends the same payment elsewhere the next time", async () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }))
    render(<Routing />)
    const mtn = screen.getByRole("button", { name: /MTN/u })
    const user = userEvent.setup()
    await user.click(mtn)
    expect(mtn.getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByText("Sent to PayPlus Africa.")).toBeTruthy()
    await user.click(mtn)
    expect(screen.getByText("Sent to FedaPay.")).toBeTruthy()
  })

  it("is drawn finished before any script runs", () => {
    expect(renderPage()).toContain("Sent to Adyen.")
  })
})
