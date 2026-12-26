import { Effect, Schema } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import type { HttpClientRequest } from "effect/http"
import { IdempotencyKey, ZepayApi } from "@zepay/api-spec"
import type { HttpApiClient } from "effect/http-api"
import { makeOperatorClient, makeZepayClient } from "../../src/effect/index.ts"
import type { OperatorClient, ZepayClient } from "../../src/effect/index.ts"

export type DefinitionClient = HttpApiClient.ForApi<typeof ZepayApi>

export interface RecordedRequest {
  readonly method: string
  readonly url: string
  readonly headers: Readonly<Record<string, string | undefined>>
  readonly body: string
}

export interface Reply {
  readonly status: number
  readonly body: unknown
}

const readRequest = (request: HttpClientRequest.HttpClientRequest, url: string): RecordedRequest => ({
  method: request.method,
  url,
  headers: { ...request.headers },
  body: request.body._tag === "Uint8Array" ? new TextDecoder().decode(request.body.body) : ""
})

export const recordingClient = (respond: (request: RecordedRequest) => Reply) => {
  const requests: Array<RecordedRequest> = []
  const client = HttpClient.make((request, url) =>
    Effect.map(Effect.sync(() => readRequest(request, url.toString())), (recorded) => {
      requests.push(recorded)
      const reply = respond(recorded)
      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify(reply.body), {
          status: reply.status,
          headers: { "content-type": "application/json" }
        })
      )
    })
  )
  return { client, requests }
}

export const fixedKey = (value: string) => () => Schema.decodeSync(IdempotencyKey)(value)

export interface TestClient {
  readonly client: Effect.Effect<ZepayClient>
  readonly requests: Array<RecordedRequest>
}

export const testClient = (
  respond: (request: RecordedRequest) => Reply,
  options?: { readonly idempotencyKey?: string; readonly apiKey?: string }
): TestClient => {
  const transport = recordingClient(respond)
  const client = makeZepayClient({
    baseUrl: "https://api.test",
    apiKey: options?.apiKey ?? "sk_test_123",
    idempotencyKey: fixedKey(options?.idempotencyKey ?? "generated-key"),
    httpClient: transport.client
  })
  return { client, requests: transport.requests }
}

export interface TestOperatorClient {
  readonly client: Effect.Effect<OperatorClient>
  readonly requests: Array<RecordedRequest>
}

export const testOperatorClient = (
  respond: (request: RecordedRequest) => Reply,
  options?: { readonly idempotencyKey?: string; readonly operatorToken?: string }
): TestOperatorClient => {
  const transport = recordingClient(respond)
  const client = makeOperatorClient({
    baseUrl: "https://api.test",
    operatorToken: options?.operatorToken ?? "operator-test-token",
    idempotencyKey: fixedKey(options?.idempotencyKey ?? "generated-key"),
    httpClient: transport.client
  })
  return { client, requests: transport.requests }
}

export const groupIdentifiers = Object.keys(ZepayApi.groups)
