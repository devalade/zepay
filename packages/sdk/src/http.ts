import { ZepayError, apiError } from "./error.ts"
import type { ApiFailure } from "./error.ts"
import { parseJson, readAs } from "./fields.ts"
import type { Fields, Json, Read } from "./fields.ts"
import type { SecretKey } from "./key.ts"
import type { Result } from "./result.ts"

export interface RequestOptions {
  /** Stops the call, retries included. */
  readonly signal?: AbortSignal | undefined
  /** How long one try may take, in milliseconds. */
  readonly timeout?: number | undefined
}

export interface WriteOptions extends RequestOptions {
  /** Your own name for this action, so doing it again never does it twice. One is made for you otherwise. */
  readonly idempotencyKey?: string | undefined
}

type Payload = string | number | boolean | undefined | { readonly [name: string]: Payload } | ReadonlyArray<Payload>

export interface Call {
  readonly method: "GET" | "POST" | "PUT" | "PATCH"
  readonly path: ReadonlyArray<string>
  readonly query?: { readonly [name: string]: string | number | undefined } | undefined
  readonly body?: Payload
  /** False when the API would do the work a second time, whatever the idempotency key says. */
  readonly repeatable: boolean
}

export interface ConnectionSettings {
  readonly secretKey: () => SecretKey
  readonly baseUrl: string
  readonly timeout: number
  readonly retries: number
  readonly fetch: typeof fetch
}

type Outcome =
  | { readonly ok: true; readonly body: Json | undefined; readonly status: number }
  | { readonly ok: false; readonly error: ZepayError; readonly again: boolean; readonly waitMs?: number | undefined }

const firstWaitMs = 500
const longestWaitMs = 8000
const longestAskedWaitMs = 60_000

const readFailure = (fields: Fields): ApiFailure => {
  const error = fields.child("error")
  return {
    code: error.text("code"),
    message: error.text("message"),
    retryable: error.flag("retryable"),
    declineCode: error.maybeText("decline_code"),
    traceId: error.maybeText("trace_id"),
    docUrl: error.maybeText("doc_url")
  }
}

/** `Retry-After` in seconds or as a date. */
const askedWaitMs = (header: string | null): number | undefined => {
  if (header === null) {
    return undefined
  }
  const seconds = Number(header)
  const wait = Number.isNaN(seconds) ? Date.parse(header) - Date.now() : seconds * 1000
  return Number.isNaN(wait) ? undefined : Math.max(0, wait)
}

const backoffMs = (tries: number): number =>
  Math.min(longestWaitMs, firstWaitMs * 2 ** tries) * (0.5 + Math.random() / 2)

const pause = (ms: number, signal: AbortSignal | undefined): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener("abort", done)
  })

const stopped = (signal: AbortSignal): ZepayError =>
  new ZepayError({
    code: "aborted",
    message: "Your signal stopped this call. If it was a write, it may still have happened.",
    cause: signal.reason
  })

const withoutAnswer = (cause: unknown, timedOut: boolean, timeout: number): ZepayError =>
  timedOut
    ? new ZepayError({
        code: "timeout",
        message: `Zepay did not answer within ${timeout} ms. Try again with the same idempotency key, or give the call a longer timeout.`,
        retryable: true,
        cause
      })
    : new ZepayError({
        code: "network_error",
        message: "Zepay could not be reached. Check this server's connection, then try again with the same idempotency key.",
        retryable: true,
        cause
      })

const refusal = (response: Response, body: Json | undefined): ZepayError => {
  const failure = readAs(body, readFailure)
  return failure.ok
    ? apiError(failure.value, response.status)
    : new ZepayError({
        code: response.status === 429 ? "rate_limited" : "unexpected_response",
        message: `Zepay answered ${response.status} without saying why. Check that baseUrl is right, and try again.`,
        status: response.status,
        retryable: response.status === 429 || response.status >= 500
      })
}

const unreadable = (problems: ReadonlyArray<string>, status: number): ZepayError =>
  new ZepayError({
    code: "unexpected_response",
    message: `Zepay's answer could not be read (${problems.join(", ")}). Update @zepay/sdk, and check that baseUrl is right.`,
    status
  })

const isStopped = (signal: AbortSignal | undefined): signal is AbortSignal => signal?.aborted === true

const mayWorkAgain = (error: ZepayError): boolean =>
  error.status === 429 || (error.status !== undefined && error.status >= 500 && (error.retryable || error.code === "internal_error"))

const unusable = /^\.{0,2}$/u

export class Connection {
  readonly #settings: ConnectionSettings

  constructor(settings: ConnectionSettings) {
    this.#settings = settings
  }

  /** Sends one call, as many times as it safely takes, and reads the answer. */
  async send<Value>(call: Call, options: WriteOptions, read: Read<Value>): Promise<Result<Value>> {
    const key = this.#settings.secretKey()
    if (!key.ok) {
      return key
    }
    if (call.path.some((segment) => unusable.test(segment.trim()))) {
      return { ok: false, error: new ZepayError({ code: "validation_failed", message: "The ID is empty. Pass the ID of the record you want." }) }
    }
    const headers = new Headers({ accept: "application/json", authorization: `Bearer ${key.value}` })
    if (call.method !== "GET") {
      headers.set("content-type", "application/json")
      headers.set("idempotency-key", options.idempotencyKey ?? crypto.randomUUID())
    }
    const outcome = await this.#persist(call, headers, options)
    if (!outcome.ok) {
      return outcome
    }
    const answer = readAs(outcome.body, read)
    return answer.ok ? answer : { ok: false, error: unreadable(answer.problems, outcome.status) }
  }

  async #persist(call: Call, headers: Headers, options: WriteOptions): Promise<Outcome> {
    for (let tries = 0; ; tries += 1) {
      const outcome = await this.#attempt(call, headers, options)
      if (outcome.ok || !outcome.again || tries >= this.#settings.retries) {
        return outcome
      }
      const wait = outcome.waitMs ?? backoffMs(tries)
      if (wait > longestAskedWaitMs) {
        return outcome
      }
      await pause(wait, options.signal)
    }
  }

  async #attempt(call: Call, headers: Headers, options: WriteOptions): Promise<Outcome> {
    const { signal } = options
    if (isStopped(signal)) {
      return { ok: false, error: stopped(signal), again: false }
    }
    const timeout = options.timeout ?? this.#settings.timeout
    const clock = AbortSignal.timeout(timeout)
    try {
      const response = await this.#settings.fetch(this.#url(call), {
        method: call.method,
        headers,
        body: call.method === "GET" ? null : JSON.stringify(call.body ?? {}),
        signal: signal === undefined ? clock : AbortSignal.any([clock, signal])
      })
      const body = parseJson(await response.text())
      if (response.ok) {
        return { ok: true, body, status: response.status }
      }
      const error = refusal(response, body)
      return {
        ok: false,
        error,
        again: mayWorkAgain(error) && (call.repeatable || response.status === 429),
        waitMs: askedWaitMs(response.headers.get("retry-after"))
      }
    } catch (error) {
      return isStopped(options.signal)
        ? { ok: false, error: stopped(options.signal), again: false }
        : { ok: false, error: withoutAnswer(error, clock.aborted, timeout), again: call.repeatable }
    }
  }

  #url(call: Call): string {
    const path = call.path.map(encodeURIComponent).join("/")
    const query = new URLSearchParams(
      Object.entries(call.query ?? {}).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]]))
    ).toString()
    return `${this.#settings.baseUrl.replace(/\/+$/u, "")}/v1/${path}${query === "" ? "" : `?${query}`}`
  }
}
