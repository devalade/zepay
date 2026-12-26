import { Cause, Context, Effect, Exit } from "effect"
import type { Types } from "effect"
import { Headers, HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from "effect/http"
import { HttpApiError } from "effect/http-api"
import { toWireError } from "@zepay/api-spec"
import { ValidationFailed } from "@zepay/domain"
import { toInternalError } from "@zepay/api-spec"
import { reportCause } from "../telemetry/errors.ts"
import type { Report } from "../telemetry/send.ts"

const requestIdHeader = "x-request-id"

export const traceIdOfRequest = (request: HttpServerRequest.HttpServerRequest): string => {
  const provided = request.headers[requestIdHeader]
  return provided !== undefined && provided.length > 0 ? provided : crypto.randomUUID()
}

/**
 * The request's trace id. The edge middleware stamps `x-request-id` on the
 * request before any route runs, so a handler and the 500 body share one id.
 */
export const traceId: Effect.Effect<string> = Effect.withFiber((fiber) =>
  Effect.succeed(traceIdOfRequest(Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)))
)

// The router reports a request whose params, query, headers or body do not
// decode as a schema defect. That is the caller's mistake, not ours, so it
// becomes the fixed 422 body instead of a 500.
const decodeFailure = (traceId: string, error: HttpApiError.HttpApiSchemaError): HttpServerResponse.HttpServerResponse => {
  const wire = toWireError(
    new ValidationFailed({ issues: [{ path: [error.kind.toLowerCase()], message: "request did not decode" }] }),
    { traceId }
  )
  return HttpServerResponse.jsonUnsafe(wire.body, { status: wire.status })
}

const fail500 = (
  report: Report,
  traceId: string,
  cause: Cause.Cause<unknown>
): Effect.Effect<HttpServerResponse.HttpServerResponse> => {
  const squashed = Cause.squash(cause)
  if (HttpApiError.HttpApiSchemaError.is(squashed)) {
    return Effect.succeed(decodeFailure(traceId, squashed))
  }
  // A path or method with no route is the caller's mistake, not a defect, and
  // answering 500 would hide an endpoint that was removed.
  if (HttpServerError.isHttpServerError(squashed) && squashed.reason._tag === "RouteNotFound") {
    return Effect.succeed(HttpServerResponse.empty({ status: 404 }))
  }
  reportCause(report, "api", cause, traceId)
  return Effect.as(
    Effect.logError(
      `request failed: ${Cause.prettyErrors(cause)
        .map((error) => (error.stack ?? error.message).slice(0, 1200))
        .join("\n")}`
    ),
    HttpServerResponse.jsonUnsafe(toInternalError(traceId), { status: 500 })
  )
}

const idempotencyHeader = "Idempotency-Key"

// Header names are case-insensitive on the wire and the shared definition spells
// this one in its canonical form, so the edge restores that spelling before the
// endpoint schema decodes it.
const canonicalHeaders = (headers: Readonly<Record<string, string>>, traceId: string) => {
  const canonical = { ...headers, [requestIdHeader]: traceId }
  const idempotencyKey = headers["idempotency-key"]
  if (idempotencyKey !== undefined) {
    Object.assign(canonical, { [idempotencyHeader]: idempotencyKey })
  }
  return canonical
}

const handle = (report: Report) => (
  httpEffect: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    Types.unhandled,
    HttpServerRequest.HttpServerRequest
  >
): Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  Types.unhandled,
  HttpServerRequest.HttpServerRequest
> =>
  Effect.withFiber((fiber) => {
    const request = Context.getUnsafe(fiber.context, HttpServerRequest.HttpServerRequest)
    const id = traceIdOfRequest(request)
    const stamped = request.modify({ headers: Headers.fromRecordUnsafe(canonicalHeaders(request.headers, id)) })
    return Effect.exit(
      httpEffect.pipe(Effect.provideService(HttpServerRequest.HttpServerRequest, stamped))
    ).pipe(
      Effect.flatMap((exit) =>
        Exit.isSuccess(exit) ? Effect.succeed(exit.value) : fail500(report, id, exit.cause)
      )
    )
  })

/**
 * The one place a defect becomes an HTTP response. Typed failures never reach
 * here: `HttpApiBuilder` encodes every declared error with its own status and
 * body. A defect is logged with its cause and answered as the fixed
 * `internal_error` body carrying the request's trace id.
 */
export const traceLayer = (report: Report) => HttpRouter.middleware(handle(report), { global: true })
