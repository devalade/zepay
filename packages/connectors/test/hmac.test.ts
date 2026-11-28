import { it, expect } from "@effect/vitest"
import { createHash, createHmac } from "node:crypto"
import { constantTimeEqual, fromHex, hmacSha256, sha256, toHex, utf8 } from "../src/simulator/hmac.ts"
import { Option } from "effect"

it.each([
  "",
  "abc",
  "a".repeat(55),
  "a".repeat(56),
  "a".repeat(64),
  "a".repeat(1000),
  "montant 1 000 ₦",
  "😀 surrogate pair"
])("sha256 matches node:crypto for %s", (input) => {
  const expected = createHash("sha256").update(input, "utf8").digest("hex")
  expect(toHex(sha256(utf8(input)))).toBe(expected)
})

it.each([
  { secret: "Jefe", body: "what do ya want for nothing?" },
  { secret: "", body: "empty key" },
  { secret: "k".repeat(63), body: "block boundary" },
  { secret: "k".repeat(64), body: "block boundary" },
  { secret: "k".repeat(65), body: "hashed key" },
  { secret: "k".repeat(200), body: "much longer than a block" },
  { secret: "secret", body: "{\"amount\":\"1000\"}" }
])("hmac-sha256 matches node:crypto for $body", ({ secret, body }) => {
  const expected = createHmac("sha256", secret).update(body, "utf8").digest("hex")
  expect(toHex(hmacSha256(secret, body))).toBe(expected)
})

it("matches RFC 4231 test case 2", () => {
  expect(toHex(hmacSha256("Jefe", "what do ya want for nothing?"))).toBe(
    "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843"
  )
})

it("round-trips hex and rejects malformed hex", () => {
  const bytes = utf8("zepay")
  const encoded = toHex(bytes)
  expect(encoded).toBe("7a65706179")
  const decoded = fromHex(encoded)
  expect(Option.isSome(decoded)).toBe(true)
  expect(Option.isNone(fromHex("abc"))).toBe(true)
  expect(Option.isNone(fromHex("zz"))).toBe(true)
  expect(Option.isNone(fromHex("1z"))).toBe(true)
})

it("compares tags in constant time and rejects other lengths", () => {
  expect(constantTimeEqual(utf8("abc"), utf8("abc"))).toBe(true)
  expect(constantTimeEqual(utf8("abc"), utf8("abd"))).toBe(false)
  expect(constantTimeEqual(utf8("abc"), utf8("ab"))).toBe(false)
})
