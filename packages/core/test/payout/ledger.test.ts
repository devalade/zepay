import { describe, expect, it } from "@effect/vitest"
import {
  AttemptId,
  ConnectorAccountId,
  EventId,
  MerchantId,
  PayoutId,
  Timestamp,
  makeMoney
} from "@zepay/domain"
import type { Payout, PayoutEvent } from "@zepay/domain"
import { Schema } from "effect"
import { postPayout } from "../../src/ledger/ledger.ts"

const eventId = Schema.decodeSync(EventId)("evt_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const payoutId = Schema.decodeSync(PayoutId)("po_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const merchantId = Schema.decodeSync(MerchantId)("mer_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const connectorAccountId = Schema.decodeSync(ConnectorAccountId)("ca_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const attemptId = Schema.decodeSync(AttemptId)("att_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const at = Schema.decodeSync(Timestamp)("2026-01-01T00:00:00.000Z")

const xof = makeMoney(1500n, "XOF")

const payout = (state: Payout["state"], accepted: boolean): Payout => ({
  id: payoutId,
  merchantId,
  amount: xof,
  recipient: { phoneNumber: "22997000000", network: "mtn", country: "BJ" },
  state,
  attempts: accepted
    ? [
        {
          id: attemptId,
          payoutId,
          connectorAccountId,
          result: "accepted",
          createdAt: at,
          updatedAt: at
        }
      ]
    : [],
  createdAt: at,
  updatedAt: at
})

const envelope = { eventId, payoutId, sequence: 2, occurredAt: at }

const balanced = (entries: ReturnType<typeof postPayout>): boolean => {
  const net = entries.reduce((total, entry) => {
    const sign = entry.direction === "credit" ? 1n : -1n
    return total + sign * entry.money.amount
  }, 0n)
  return net === 0n
}

describe("payout ledger", () => {
  it("reserves the amount when a provider accepts", () => {
    const event: PayoutEvent = { _tag: "payout_processing", ...envelope }
    const entries = postPayout(event, payout("processing", true))
    expect(balanced(entries)).toBe(true)
    expect(entries.map((entry) => [entry.account, entry.direction])).toEqual([
      ["merchant_receivable", "debit"],
      ["payouts_pending", "credit"]
    ])
  })

  it("moves the reservation to the payouts account and posts the fee", () => {
    const event: PayoutEvent = {
      _tag: "payout_succeeded",
      ...envelope,
      fee: { amount: makeMoney(75n, "XOF"), source: "estimated" }
    }
    const entries = postPayout(event, payout("succeeded", true))
    expect(balanced(entries)).toBe(true)
    expect(
      entries.filter((entry) => entry.account === "payouts").map((entry) => entry.money.amount)
    ).toEqual([1500n])
    expect(entries.filter((entry) => entry.account === "fees")).toHaveLength(1)
  })

  it("releases the reservation when an accepted payout fails", () => {
    const event: PayoutEvent = { _tag: "payout_failed", ...envelope, failureReason: "unknown" }
    const entries = postPayout(event, payout("failed", true))
    expect(balanced(entries)).toBe(true)
    expect(entries.map((entry) => entry.account)).toEqual(["payouts_pending", "merchant_receivable"])
  })

  it("posts nothing for a payout refused before acceptance", () => {
    const event: PayoutEvent = { _tag: "payout_failed", ...envelope, failureReason: "recipient_not_found" }
    expect(postPayout(event, payout("failed", false))).toEqual([])
  })
})
