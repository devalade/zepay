import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import {
  ConnectorAccountId,
  ConnectorDeclined,
  ConnectorTimeout,
  makeMoney,
  MerchantId
} from "@zepay/domain"
import { bandOf, datapointOf, toDataPoint } from "../../src/analytics/datapoint.ts"
import type { AttemptFacts } from "../../src/analytics/datapoint.ts"
import { recordOutcome } from "../../src/analytics/record.ts"
import { merchantId } from "../fixtures.ts"

const merchant = Schema.decodeUnknownSync(MerchantId)(merchantId)
const accountId = Schema.decodeUnknownSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")

const facts = (overrides: Partial<AttemptFacts> = {}): AttemptFacts => ({
  merchantId: merchant,
  connectorAccountId: accountId,
  connector: "simulator",
  method: "card",
  country: "NG",
  amount: makeMoney(5000n, "NGN"),
  result: "captured",
  latencyMs: 42,
  ...overrides
})

const spy = () => {
  const points: Array<AnalyticsEngineDataPoint> = []
  const dataset: AnalyticsEngineDataset = {
    writeDataPoint: (event) => {
      points.push(event ?? {})
    }
  }
  return { dataset, points }
}

const authorizedFlag = (result: AttemptFacts["result"]): number | undefined =>
  toDataPoint(datapointOf(facts({ result }))).doubles?.[2]

describe("analytics datapoint", () => {
  it("puts every field in its fixed slot", () => {
    const point = toDataPoint(datapointOf(facts()))
    expect(point.indexes).toEqual([merchantId])
    expect(point.blobs).toEqual([
      "ca_01ARZ3NDEKTSV4RRFFQ69G5FAV",
      "simulator",
      "card",
      "NGN",
      "NG",
      "lt_10000",
      "captured",
      "",
      "",
      ""
    ])
    expect(point.doubles).toEqual([5000, 42, 1])
  })

  it("carries the error class, tag and decline code of a declined attempt", () => {
    const error = new ConnectorDeclined({
      declineCode: "insufficient_funds",
      rawCode: "02",
      rawMessage: "Insufficient funds"
    })
    const point = toDataPoint(datapointOf(facts({ result: "declined", error })))
    expect(point.blobs?.slice(6)).toEqual([
      "declined",
      "payment_declined",
      "ConnectorDeclined",
      "insufficient_funds"
    ])
    expect(point.doubles?.[2]).toBe(0)
  })

  it("reports a non-decline error without a decline code", () => {
    const point = toDataPoint(datapointOf(facts({ result: "failed", error: new ConnectorTimeout({}) })))
    expect(point.blobs?.slice(6)).toEqual([
      "failed",
      "connector_timeout",
      "ConnectorTimeout",
      ""
    ])
  })

  it("bands the amount by minor units", () => {
    expect(bandOf(0n)).toBe("lt_100")
    expect(bandOf(99n)).toBe("lt_100")
    expect(bandOf(100n)).toBe("lt_1000")
    expect(bandOf(999n)).toBe("lt_1000")
    expect(bandOf(1000n)).toBe("lt_10000")
    expect(bandOf(9_999_999n)).toBe("gte_1000000")
  })

  it("counts only authorized and captured attempts as authorized", () => {
    expect(authorizedFlag("authorized")).toBe(1)
    expect(authorizedFlag("captured")).toBe(1)
    expect(authorizedFlag("pending")).toBe(0)
    expect(authorizedFlag("declined")).toBe(0)
    expect(authorizedFlag("failed")).toBe(0)
  })

  it("writes the datapoint once", async () => {
    const { dataset, points } = spy()
    await Effect.runPromise(recordOutcome(dataset, datapointOf(facts())))
    expect(points).toHaveLength(1)
    expect(points[0]?.blobs?.[1]).toBe("simulator")
  })

  it("never fails the caller when the write throws", async () => {
    const failing: AnalyticsEngineDataset = {
      writeDataPoint: () => {
        throw new Error("analytics engine quota exceeded")
      }
    }
    await expect(Effect.runPromise(recordOutcome(failing, datapointOf(facts())))).resolves.toBeUndefined()
  })
})
