export type JsonValue = string | number | boolean | null | JsonObject | ReadonlyArray<JsonValue>

export interface JsonObject {
  readonly [key: string]: JsonValue
}

export interface Reply {
  readonly status: number
  readonly body: JsonObject | undefined
  readonly text: string
}

export interface Client {
  readonly get: (path: string) => Promise<Reply>
  readonly post: (path: string, body: unknown, idempotencyKey?: string) => Promise<Reply>
  readonly put: (path: string, body: unknown, idempotencyKey?: string) => Promise<Reply>
  readonly patch: (path: string, body: unknown, idempotencyKey?: string) => Promise<Reply>
  readonly postRaw: (
    path: string,
    body: string,
    headers: Readonly<Record<string, string>>
  ) => Promise<Reply>
}

export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value)

export const isJsonArray = (value: unknown): value is ReadonlyArray<JsonValue> => Array.isArray(value)

export const stringField = (body: JsonObject | undefined, key: string): string | undefined => {
  if (body === undefined) {
    return undefined
  }
  const value = body[key]
  return typeof value === "string" ? value : undefined
}

export const objectField = (body: JsonObject | undefined, key: string): JsonObject | undefined => {
  if (body === undefined) {
    return undefined
  }
  const value = body[key]
  return isJsonObject(value) ? value : undefined
}

export const arrayField = (body: JsonObject | undefined, key: string): ReadonlyArray<JsonValue> => {
  if (body === undefined) {
    return []
  }
  const value = body[key]
  return isJsonArray(value) ? value : []
}

const parseObject = (text: string): JsonObject | undefined => {
  if (text.length === 0) {
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(text)
    return isJsonObject(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

const requestHeaders = (apiKey: string, idempotencyKey?: string, contentType?: string): Headers => {
  const headers = new Headers()
  headers.set("authorization", `Bearer ${apiKey}`)
  if (contentType !== undefined) {
    headers.set("content-type", contentType)
  }
  if (idempotencyKey !== undefined) {
    headers.set("idempotency-key", idempotencyKey)
  }
  return headers
}

const send = async (
  baseUrl: string,
  apiKey: string,
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  body: unknown,
  idempotencyKey: string | undefined
): Promise<Reply> => {
  const headers = requestHeaders(
    apiKey,
    idempotencyKey,
    body === undefined ? undefined : "application/json"
  )
  const request: RequestInit =
    body === undefined
      ? { method, headers }
      : { method, headers, body: JSON.stringify(body) }
  const response = await fetch(`${baseUrl}${path}`, request)
  const text = await response.text()
  return { status: response.status, body: parseObject(text), text }
}

const sendRaw = async (
  baseUrl: string,
  apiKey: string,
  path: string,
  body: string,
  headers: Readonly<Record<string, string>>
): Promise<Reply> => {
  const merged = requestHeaders(apiKey, undefined, "application/json")
  for (const [key, value] of Object.entries(headers)) {
    merged.set(key, value)
  }
  const response = await fetch(`${baseUrl}${path}`, { method: "POST", headers: merged, body })
  const text = await response.text()
  return { status: response.status, body: parseObject(text), text }
}

export const createClient = (baseUrl: string, apiKey: string): Client => ({
  get: (path) => send(baseUrl, apiKey, "GET", path, undefined, undefined),
  post: (path, body, idempotencyKey) => send(baseUrl, apiKey, "POST", path, body, idempotencyKey),
  put: (path, body, idempotencyKey) => send(baseUrl, apiKey, "PUT", path, body, idempotencyKey),
  patch: (path, body, idempotencyKey) => send(baseUrl, apiKey, "PATCH", path, body, idempotencyKey),
  postRaw: (path, body, headers) => sendRaw(baseUrl, apiKey, path, body, headers)
})

export const mapLimit = async <T, R>(
  items: ReadonlyArray<T>,
  limit: number,
  work: (item: T) => Promise<R>
): Promise<Array<R>> => {
  const size = Math.max(1, limit)
  const output: Array<R> = []
  for (let start = 0; start < items.length; start += size) {
    const chunk = items.slice(start, start + size)
    const done = await Promise.all(chunk.map((item) => work(item)))
    output.push(...done)
  }
  return output
}
