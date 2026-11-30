import { ConnectorDeclined, ConnectorInvalidRequest } from "@zepay/domain"
import type { DeclineCode, Timestamp } from "@zepay/domain"
import { Schema } from "effect"
import { describe, expect, it } from "vitest"
import { declineKind, failureKind, prefersDifferentAccount } from "../../src/recovery/kind.ts"
import { nextRecovery } from "../../src/recovery/plan.ts"
import { countryTimeZone } from "../../src/recovery/time.ts"

const at = (iso: string): Timestamp => Schema.decodeSync(Schema.DateTimeUtcFromString)(iso)

const iso = (value: Timestamp): string =>
  Schema.encodeSync(Schema.DateTimeUtcFromString)(value)

const soft: ReadonlyArray<DeclineCode> = [
  "insufficient_funds",
  "processing_error",
  "limit_exceeded",
  "do_not_honor",
  "generic_decline"
]

const hard: ReadonlyArray<DeclineCode> = [
  "lost_or_stolen",
  "fraud_suspected",
  "expired_card",
  "incorrect_cvc",
  "card_not_supported",
  "currency_not_supported",
  "authentication_required"
]

describe("a decline is soft or hard", () => {
  it("classifies every decline code", () => {
    for (const code of soft) {
      expect({ code, kind: declineKind(code) }).toEqual({ code, kind: "soft" })
    }
    for (const code of hard) {
      expect({ code, kind: declineKind(code) }).toEqual({ code, kind: "hard" })
    }
  })

  it("treats a refused phone number as a hard failure and leaves other requests alone", () => {
    const phone = new ConnectorInvalidRequest({ field: "phoneNumber" })
    const amount = new ConnectorInvalidRequest({ field: "amount" })
    expect(failureKind(phone)).toBe("hard")
    expect(failureKind(amount)).toBeUndefined()
    expect(failureKind(new ConnectorDeclined({
      declineCode: "insufficient_funds",
      rawCode: "51",
      rawMessage: "Insufficient funds"
    }))).toBe("soft")
  })

  it("sends a processing or generic decline elsewhere", () => {
    expect(prefersDifferentAccount("processing_error")).toBe(true)
    expect(prefersDifferentAccount("generic_decline")).toBe(true)
    expect(prefersDifferentAccount("insufficient_funds")).toBe(false)
  })
})

describe("the recovery plan", () => {
  const start = at("2026-01-02T10:00:00.000Z")

  it("tries insufficient funds on day 1, day 3, then at 09:00 on the 1st or 15th", () => {
    const first = nextRecovery({
      code: "insufficient_funds",
      tries: [start],
      startedAt: start,
      declinedAt: start,
      country: "NG"
    })
    expect(first).toEqual({ _tag: "retry", at: at("2026-01-03T10:00:00.000Z"), differentAccount: false })

    const second = nextRecovery({
      code: "insufficient_funds",
      tries: [start, at("2026-01-03T10:00:00.000Z")],
      startedAt: start,
      declinedAt: at("2026-01-03T10:00:00.000Z"),
      country: "NG"
    })
    expect(second).toEqual({ _tag: "retry", at: at("2026-01-05T10:00:00.000Z"), differentAccount: false })

    // 09:00 in Lagos is 08:00 UTC, and the 15th comes before the 1st.
    const third = nextRecovery({
      code: "insufficient_funds",
      tries: [start, at("2026-01-03T10:00:00.000Z"), at("2026-01-05T10:00:00.000Z")],
      startedAt: start,
      declinedAt: at("2026-01-05T10:00:00.000Z"),
      country: "NG"
    })
    expect(third).toEqual({ _tag: "retry", at: at("2026-01-15T08:00:00.000Z"), differentAccount: false })
  })

  it("reads 09:00 in the merchant's own zone", () => {
    const ghana = nextRecovery({
      code: "insufficient_funds",
      tries: [start, at("2026-01-03T10:00:00.000Z"), at("2026-01-05T10:00:00.000Z")],
      startedAt: start,
      declinedAt: at("2026-01-05T10:00:00.000Z"),
      country: "GH"
    })
    expect(ghana._tag === "retry" ? iso(ghana.at) : "stopped").toBe("2026-01-15T09:00:00.000Z")
    expect(countryTimeZone("ng")).toBe("Africa/Lagos")
    expect(countryTimeZone("ZZ")).toBe("UTC")
  })

  it("stops when the next 09:00 falls past the fourteenth day", () => {
    const late = at("2026-01-16T10:00:00.000Z")
    const decision = nextRecovery({
      code: "insufficient_funds",
      tries: [late, at("2026-01-17T10:00:00.000Z"), at("2026-01-19T10:00:00.000Z")],
      startedAt: late,
      declinedAt: at("2026-01-19T10:00:00.000Z"),
      country: "NG"
    })
    expect(decision).toEqual({ _tag: "stop", reason: "window_passed" })
  })

  it("retries a processing error after an hour, then a day, on another account", () => {
    const first = nextRecovery({
      code: "processing_error",
      tries: [start],
      startedAt: start,
      declinedAt: start,
      country: "NG"
    })
    expect(first).toEqual({ _tag: "retry", at: at("2026-01-02T11:00:00.000Z"), differentAccount: true })

    const second = nextRecovery({
      code: "processing_error",
      tries: [start, at("2026-01-02T11:00:00.000Z")],
      startedAt: start,
      declinedAt: at("2026-01-02T11:00:00.000Z"),
      country: "NG"
    })
    expect(second).toEqual({ _tag: "retry", at: at("2026-01-03T10:00:00.000Z"), differentAccount: true })

    const third = nextRecovery({
      code: "processing_error",
      tries: [start, at("2026-01-02T11:00:00.000Z"), at("2026-01-03T10:00:00.000Z")],
      startedAt: start,
      declinedAt: at("2026-01-03T10:00:00.000Z"),
      country: "NG"
    })
    expect(third).toEqual({ _tag: "stop", reason: "exhausted" })
  })

  it("never schedules a fifth try", () => {
    const tries = [
      start,
      at("2026-01-03T10:00:00.000Z"),
      at("2026-01-05T10:00:00.000Z"),
      at("2026-01-08T10:00:00.000Z")
    ]
    expect(
      nextRecovery({
        code: "insufficient_funds",
        tries,
        startedAt: start,
        declinedAt: at("2026-01-08T10:00:00.000Z"),
        country: "NG"
      })
    ).toEqual({ _tag: "stop", reason: "exhausted" })
  })

  it("stops at the first hard decline", () => {
    for (const code of hard) {
      expect(
        nextRecovery({ code, tries: [start], startedAt: start, declinedAt: start, country: "NG" })
      ).toEqual({ _tag: "stop", reason: "hard_decline" })
    }
  })
})
