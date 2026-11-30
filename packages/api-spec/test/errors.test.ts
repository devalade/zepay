import { expect, it } from "@effect/vitest"
import { Option, Schema } from "effect"
import {
  AttemptId,
  ConnectorDeclined,
  connectorErrorSamples,
  errorTaxonomy,
  httpStatus,
  isRetryable,
  paymentErrorSamples,
  payoutErrorSamples,
  sellingErrorSamples,
  subscriptionErrorSamples,
  emailErrorSamples,
  reconciliationErrorSamples,
  webhookErrorSamples,
  toPublicCode
} from "@zepay/domain"
import type { DomainError } from "@zepay/domain"
import {
  InternalError,
  WireErrorBody,
  apiErrorCases,
  internalErrorCode,
  PaymentDeclinedError,
  openApiDocument,
  toInternalError,
  toWireError
} from "@zepay/api-spec"
import { statusOfErrorCase } from "./support.ts"

const traceId = "trace_01ARZ3NDEKTSV4RRFFQ69G5FAV"
const attemptId = Schema.decodeSync(AttemptId)("att_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const doc = openApiDocument()

const domainErrorSamples: ReadonlyArray<DomainError> = [
  ...Object.values(connectorErrorSamples),
  ...Object.values(paymentErrorSamples),
  ...Object.values(payoutErrorSamples),
  ...Object.values(sellingErrorSamples),
  ...Object.values(subscriptionErrorSamples),
  ...Object.values(emailErrorSamples),
  ...Object.values(reconciliationErrorSamples),
  ...Object.values(webhookErrorSamples)
]

it("publishes every domain error tag once in the taxonomy", () => {
  expect(errorTaxonomy).toHaveLength(domainErrorSamples.length)
  expect(new Set(errorTaxonomy.map((entry) => entry.tag)).size).toBe(errorTaxonomy.length)
})

it("has one wire case for every domain error tag", () => {
  const wireTags = Object.keys(apiErrorCases).sort()
  const domainTags = errorTaxonomy.map((entry) => entry.tag).sort()

  expect(wireTags).toEqual(domainTags)
})

it("annotates every wire case with the status the domain assigns", () => {
  for (const entry of errorTaxonomy) {
    expect(statusOfErrorCase(doc, `${entry.tag}Error`)).toBe(entry.httpStatus)
  }
  expect(statusOfErrorCase(doc, "InternalError")).toBe(500)
})

it("encodes every domain error into a body its wire case accepts", () => {
  for (const sample of domainErrorSamples) {
    const result = toWireError(sample, { traceId })
    const decoded = Schema.decodeUnknownSync(WireErrorBody)(result.body)

    expect(result.status).toBe(httpStatus(sample))
    expect(decoded.error.type).toBe(sample._tag)
    expect(decoded.error.code).toBe(toPublicCode(sample))
    expect(decoded.error.retryable).toBe(isRetryable(sample))
    expect(decoded.error.trace_id).toBe(traceId)
    expect(decoded.error.doc_url.endsWith(`#${toPublicCode(sample)}`)).toBe(true)
    expect(decoded.error.message.length).toBeGreaterThan(0)
    expect(Schema.is(apiErrorCases[sample._tag])(result.body)).toBe(true)
  }
})

it("carries the decline code and attempt id only when they exist", () => {
  const declined = toWireError(connectorErrorSamples.ConnectorDeclined, {
    traceId,
    attemptId
  })

  expect("decline_code" in declined.body.error).toBe(true)
  expect(declined.body.error.decline_code).toBe("generic_decline")
  expect(declined.body.error.attempt_id).toBe(attemptId)

  const notFound = toWireError(paymentErrorSamples.PaymentNotFound, { traceId })

  expect("decline_code" in notFound.body.error).toBe(false)
  expect("attempt_id" in notFound.body.error).toBe(false)
})

it("keeps the fixed error body shape", () => {
  const declined = toWireError(connectorErrorSamples.ConnectorDeclined, { traceId, attemptId })
  const notFound = toWireError(paymentErrorSamples.PaymentNotFound, { traceId })

  expect(Object.keys(declined.body.error).sort()).toEqual([
    "attempt_id",
    "code",
    "decline_code",
    "doc_url",
    "message",
    "retryable",
    "trace_id",
    "type"
  ])
  expect(Object.keys(notFound.body.error).sort()).toEqual([
    "code",
    "doc_url",
    "message",
    "retryable",
    "trace_id",
    "type"
  ])
  expect(Option.isSome(Schema.decodeUnknownOption(WireErrorBody)(declined.body))).toBe(true)
})

it("accepts a retryable decline with its decline code", () => {
  const declined = new ConnectorDeclined({
    declineCode: "processing_error",
    rawCode: "91",
    rawMessage: "Issuer switch inoperative"
  })
  const result = toWireError(declined, { traceId })
  const decoded = Schema.decodeUnknownSync(WireErrorBody)(result.body)

  expect(result.status).toBe(402)
  expect(decoded.error.retryable).toBe(true)
  expect(decoded.error.decline_code).toBe("processing_error")
  expect(Schema.is(PaymentDeclinedError)(result.body)).toBe(true)
})

it("maps internal defects to a 500 internal_error with a trace id", () => {
  const body = toInternalError(traceId)

  expect(Schema.decodeUnknownSync(InternalError)(body)).toEqual(body)
  expect(body.error.code).toBe(internalErrorCode)
  expect(body.error.retryable).toBe(false)
  expect(body.error.trace_id).toBe(traceId)
  expect(Object.keys(body.error).sort()).toEqual([
    "code",
    "doc_url",
    "message",
    "retryable",
    "trace_id",
    "type"
  ])
})
