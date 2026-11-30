import { Effect, Option, Schema } from "effect"
import { FetchHttpClient } from "effect/http"
import { HttpApiBuilder } from "effect/http-api"
import { HttpServerRequest, HttpServerResponse } from "effect/http"
import { PspWebhookAcknowledgement, ZepayApi, toInternalError, toWireError } from "@zepay/api-spec"
import { Unauthorized } from "@zepay/domain"
import { Bindings } from "../env.ts"
import { accountByAnyId } from "../db/connector-accounts.ts"
import { connectorForRow } from "../connectors/cache.ts"
import { vaultKeyOf } from "../sealing.ts"
import { traceId } from "../http/trace.ts"
import { ingest } from "./inbound.ts"
import { encodePspEvent } from "./messages.ts"

const acknowledgement = Schema.encodeSync(PspWebhookAcknowledgement)({ received: true })

const answer = (body: unknown, status: number): HttpServerResponse.HttpServerResponse =>
  HttpServerResponse.jsonUnsafe(body, { status })

/**
 * An unknown account, a connector that does not match the path, a disabled
 * account, and a bad signature all answer the same 401: a caller that cannot be
 * trusted learns nothing about which accounts exist.
 */
const unauthorized = (trace: string): HttpServerResponse.HttpServerResponse =>
  answer(toWireError(new Unauthorized(), { traceId: trace }).body, 401)

const retryLater = (trace: string): HttpServerResponse.HttpServerResponse =>
  answer(toInternalError(trace), 503)

export const PspWebhooksLive = HttpApiBuilder.group(ZepayApi, "pspWebhooks", (handlers) =>
  handlers.handle("receive", ({ params, payload }) =>
    Effect.gen(function* () {
      const env = yield* Bindings
      const request = yield* HttpServerRequest.HttpServerRequest
      const trace = yield* traceId
      const account = yield* accountByAnyId(env.DB, params.connectorAccountId)
      if (account === undefined || account.connector !== params.connector || account.status !== "enabled") {
        yield* Effect.logWarning(`psp webhook refused for ${params.connector}/${params.connectorAccountId}`)
        return unauthorized(trace)
      }
      const vaultKey = vaultKeyOf(env)
      if (Option.isNone(vaultKey)) {
        return yield* Effect.die(new Error("VAULT_KEY is not configured, refusing to read connector credentials"))
      }
      const connector = yield* connectorForRow(account, vaultKey.value).pipe(
        Effect.mapError((error) => new Error(`connector credentials did not open: ${error._tag}`)),
        Effect.orDie
      )
      const outcome = yield* ingest(connector, account.connector, {
        rawBody: payload,
        headers: request.headers,
        method: request.method,
        url: request.url
      }).pipe(Effect.provide(FetchHttpClient.layer))
      switch (outcome._tag) {
        case "rejected":
          yield* Effect.logWarning(`psp webhook refused: ${outcome.reason}`)
          return unauthorized(trace)
        case "retry":
          yield* Effect.logWarning(`psp webhook awaits a retry: ${outcome.reason}`)
          return retryLater(trace)
        case "dropped":
          yield* Effect.logWarning(`psp webhook acknowledged without an event: ${outcome.reason}`)
          return answer(acknowledgement, 200)
        case "events":
          for (const event of outcome.events) {
            const message = encodePspEvent({
              connectorAccountId: params.connectorAccountId,
              connector: account.connector,
              event
            })
            yield* Effect.tryPromise({
              try: () => env.PSP_EVENTS.send(message),
              catch: (cause) => new Error(`psp_events send failed: ${String(cause)}`)
            }).pipe(Effect.orDie)
          }
          return answer(acknowledgement, 202)
        default: {
          const unreachable: never = outcome
          return unreachable
        }
      }
    })
  )
)
