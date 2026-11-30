import { Clock, Effect, Option } from "effect"
import type { HttpClient } from "effect/http"
import { ConnectorAuthFailed } from "@zepay/domain"
import type { ConnectorError } from "@zepay/domain"
import type { WebhookRequest } from "../protocol.ts"
import type { PawapayPublicKey } from "./wire.ts"

export const contentDigestHeader = "content-digest"
export const signatureHeader = "signature"
export const signatureInputHeader = "signature-input"

const clockSkewMillis = 300_000

type PublicKey = Awaited<ReturnType<typeof crypto.subtle.importKey>>

const bytesToBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

const base64ToBytes = (value: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(value), (character) => character.charCodeAt(0))

const digestOf = (rawBody: string): Effect.Effect<string> =>
  Effect.promise(async () => {
    const digest = await crypto.subtle.digest("SHA-512", new TextEncoder().encode(rawBody))
    return bytesToBase64(new Uint8Array(digest))
  })

const digestValueOf = (header: string): Option.Option<string> => {
  const match = /sha-512=:([^:]+):/i.exec(header)
  return match?.[1] === undefined ? Option.none() : Option.some(match[1])
}

interface SignatureParams {
  readonly label: string
  readonly covered: ReadonlyArray<string>
  readonly params: Readonly<Record<string, string>>
  /** The inner list plus parameters, exactly as signed in `@signature-params`. */
  readonly inner: string
}

const parseSignatureInput = (header: string): Option.Option<SignatureParams> => {
  const trimmed = header.trim()
  const equals = trimmed.indexOf("=")
  if (equals <= 0) {
    return Option.none()
  }
  const label = trimmed.slice(0, equals).trim()
  const rest = trimmed.slice(equals + 1).trim()
  if (!rest.startsWith("(")) {
    return Option.none()
  }
  const close = rest.indexOf(")")
  if (close < 0) {
    return Option.none()
  }
  const covered = Array.from(rest.slice(1, close).matchAll(/"([^"]+)"/g), (match) => match[1])
  if (covered.some((component) => component === undefined)) {
    return Option.none()
  }
  const params: Record<string, string> = {}
  for (const piece of rest.slice(close + 1).split(";").slice(1)) {
    const separator = piece.indexOf("=")
    if (separator <= 0) {
      continue
    }
    const name = piece.slice(0, separator).trim().toLowerCase()
    const raw = piece.slice(separator + 1).trim()
    params[name] = raw.startsWith("\"") && raw.endsWith("\"") ? raw.slice(1, -1) : raw
  }
  return Option.some({
    label,
    covered: covered.filter((component): component is string => component !== undefined),
    params,
    inner: rest
  })
}

const signatureFor = (header: string, label: string): Option.Option<string> => {
  for (const entry of header.split(",")) {
    const separator = entry.indexOf("=")
    if (separator <= 0 || entry.slice(0, separator).trim() !== label) {
      continue
    }
    const value = entry.slice(separator + 1).trim()
    if (value.startsWith(":") && value.endsWith(":") && value.length > 2) {
      return Option.some(value.slice(1, -1))
    }
  }
  return Option.none()
}

const signatureBaseOf = (request: WebhookRequest, params: SignatureParams): Option.Option<string> => {
  const lines: Array<string> = []
  for (const component of params.covered) {
    if (component === "@method") {
      if (request.method === undefined) {
        return Option.none()
      }
      lines.push(`"@method": ${request.method}`)
      continue
    }
    if (component === "@target-uri") {
      if (request.url === undefined) {
        return Option.none()
      }
      lines.push(`"@target-uri": ${request.url}`)
      continue
    }
    if (component.startsWith("@")) {
      return Option.none()
    }
    const value = request.headers[component.toLowerCase()]
    if (value === undefined) {
      return Option.none()
    }
    lines.push(`"${component.toLowerCase()}": ${value}`)
  }
  lines.push(`"@signature-params": ${params.inner}`)
  return Option.some(lines.join("\n"))
}

const pemToDer = (pem: string): Option.Option<Uint8Array<ArrayBuffer>> => {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, "")
    .replace(/-----END [^-]+-----/, "")
    .replaceAll(/\s/g, "")
  return body === "" ? Option.none() : Option.liftThrowable(base64ToBytes)(body)
}

const importPublicKey = (pem: string): Effect.Effect<PublicKey, ConnectorAuthFailed> => {
  const der = pemToDer(pem)
  if (Option.isNone(der)) {
    return Effect.fail(new ConnectorAuthFailed())
  }
  return Effect.tryPromise({
    try: () => crypto.subtle.importKey("spki", der.value, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]),
    catch: () => new ConnectorAuthFailed()
  })
}

/**
 * RFC 9421 signs a DER ECDSA value, while WebCrypto verifies the fixed-width
 * `r || s` form, so the SEQUENCE is unwrapped and each integer padded to 32
 * bytes.
 */
const derSignatureToRaw = (der: Uint8Array<ArrayBuffer>): Option.Option<Uint8Array<ArrayBuffer>> => {
  if (der[0] !== 0x30) {
    return Option.none()
  }
  const lengthByte = der[1] ?? 0
  let offset = (lengthByte & 0x80) === 0 ? 2 : 2 + (lengthByte & 0x7f)
  const readInteger = (): Option.Option<Uint8Array<ArrayBuffer>> => {
    if (der[offset] !== 0x02) {
      return Option.none()
    }
    const length = der[offset + 1] ?? 0
    const start = offset + 2
    const bytes = der.slice(start, start + length)
    offset = start + length
    let first = 0
    while (first < bytes.length - 1 && bytes[first] === 0) {
      first += 1
    }
    const trimmed = bytes.slice(first)
    if (trimmed.length > 32) {
      return Option.none()
    }
    const padded = new Uint8Array(32)
    padded.set(trimmed, 32 - trimmed.length)
    return Option.some(padded)
  }
  const r = readInteger()
  const s = readInteger()
  if (Option.isNone(r) || Option.isNone(s)) {
    return Option.none()
  }
  const raw = new Uint8Array(64)
  raw.set(r.value, 0)
  raw.set(s.value, 32)
  return Option.some(raw)
}

const verifySignature = (key: PublicKey, base: string, signature: Uint8Array<ArrayBuffer>): Effect.Effect<boolean> =>
  Effect.promise(async () => {
    const raw = derSignatureToRaw(signature)
    if (Option.isNone(raw)) {
      return false
    }
    return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw.value, new TextEncoder().encode(base))
  })

/**
 * A callback with no `Content-Digest` is accepted: pawaPay's status always comes
 * from `GET /v2/deposits/{id}`, never from the body. A signed callback is
 * checked against the digest and the public key named by `keyid`.
 */
export const verifyPawapayWebhook = (
  request: WebhookRequest,
  fetchPublicKeys: Effect.Effect<ReadonlyArray<PawapayPublicKey>, ConnectorError, HttpClient.HttpClient>
): Effect.Effect<void, ConnectorError, HttpClient.HttpClient> =>
  Effect.gen(function*() {
    const digestHeader = request.headers[contentDigestHeader]
    if (digestHeader === undefined) {
      return
    }
    const providedDigest = digestValueOf(digestHeader)
    if (Option.isNone(providedDigest)) {
      return yield* new ConnectorAuthFailed()
    }
    const expectedDigest = yield* digestOf(request.rawBody)
    if (providedDigest.value !== expectedDigest) {
      return yield* new ConnectorAuthFailed()
    }
    const inputHeader = request.headers[signatureInputHeader]
    const signatureValue = request.headers[signatureHeader]
    if (inputHeader === undefined || signatureValue === undefined) {
      return yield* new ConnectorAuthFailed()
    }
    const params = parseSignatureInput(inputHeader)
    if (Option.isNone(params)) {
      return yield* new ConnectorAuthFailed()
    }
    const keyid = params.value.params["keyid"]
    if (keyid === undefined) {
      return yield* new ConnectorAuthFailed()
    }
    const created = params.value.params["created"]
    if (created !== undefined) {
      const seconds = Number.parseInt(created, 10)
      const now = yield* Clock.currentTimeMillis
      if (Number.isNaN(seconds) || Math.abs(now - seconds * 1000) > clockSkewMillis) {
        return yield* new ConnectorAuthFailed()
      }
    }
    const base = signatureBaseOf(request, params.value)
    if (Option.isNone(base)) {
      return yield* new ConnectorAuthFailed()
    }
    const encoded = signatureFor(signatureValue, params.value.label)
    if (Option.isNone(encoded)) {
      return yield* new ConnectorAuthFailed()
    }
    const signature = Option.liftThrowable(base64ToBytes)(encoded.value)
    if (Option.isNone(signature)) {
      return yield* new ConnectorAuthFailed()
    }
    const keys = yield* fetchPublicKeys
    const entry = keys.find((candidate) => candidate.id === keyid)
    if (entry === undefined) {
      return yield* new ConnectorAuthFailed()
    }
    const key = yield* importPublicKey(entry.key)
    const valid = yield* verifySignature(key, base.value, signature.value)
    if (!valid) {
      return yield* new ConnectorAuthFailed()
    }
  })
