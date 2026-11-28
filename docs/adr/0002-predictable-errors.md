# ADR 0002 — Predictable error management

Status: accepted (2026-11-28)

Decision (user): "it should be predictable on error management."

- All failures are `Schema.TaggedError` classes in closed unions:
  `ConnectorError` (adapters) → `PaymentError` (domain) → wire `ApiError`.
- Every PSP response is mapped by its adapter to a `ConnectorError` with a
  closed `DeclineCode`; each mapping row has a test.
- `retryable` is a pure, exhaustive function of the error tag (+ decline code).
  Only retryable errors trigger cascade/retry.
- No `throw`, no untyped `catchAll`, no `unknown` in error channels. Exported
  functions declare `Effect.fn.Return<A, E>`.
- Defects are caught once at the HTTP edge → 500 `internal_error` with a
  `trace_id`. Wire error body shape is fixed and versioned.
- The taxonomy is served at `GET /v1/errors` and generated into
  `docs/errors.md`; CI fails on drift.
