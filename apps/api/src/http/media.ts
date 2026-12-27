import { Effect, Option, Schema } from "effect"
import { sessionCookieName, toInternalError, toWireError } from "@zepay/api-spec"
import {
  ImageTooLarge,
  ImageTypeNotAllowed,
  ProductId,
  ProductNotFound,
  Unauthorized,
  ValidationFailed
} from "@zepay/domain"
import type { DomainError } from "@zepay/domain"
import { merchantForKey } from "../auth/keys.ts"
import type { MerchantKey } from "../auth/keys.ts"
import { sessionMerchant } from "../auth/sessions.ts"
import { findProduct, imageRowsOf, replaceProductImages } from "../db/catalog.ts"
import { contentTypeOf, extensionOf, maxImageBytes, sniffImage, stripMetadata } from "../media/images.ts"
import { imageCacheControl, mediaKeyOf, mediaPath, mediaUrlOf, putImage, readImage } from "../media/store.ts"
import { nowIso } from "../time.ts"

export const productImageLimit = 4

const productPath = /^\/v1\/products\/([^/]+)\/images$/u

/** A browser must not guess another type for something a seller uploaded. */
const asDeclared = { "x-content-type-options": "nosniff" }

const jsonResponse = (body: unknown, status: number): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...asDeclared }
  })

const failureResponse = (error: DomainError, traceId: string): Response => {
  const wire = toWireError(error, { traceId })
  return jsonResponse(wire.body, wire.status)
}

const bearerOf = (request: Request): string | undefined => {
  const header = request.headers.get("authorization")
  return header !== null && header.startsWith("Bearer ") ? header.slice("Bearer ".length) : undefined
}

export const cookieOf = (request: Request, name: string): string | undefined => {
  const header = request.headers.get("cookie")
  if (header === null) {
    return undefined
  }
  for (const part of header.split(";")) {
    const trimmed = part.trim()
    if (trimmed.startsWith(`${name}=`)) {
      return trimmed.slice(name.length + 1)
    }
  }
  return undefined
}

const sellerOfRequest = (
  request: Request,
  env: Env
): Effect.Effect<MerchantKey | undefined> =>
  Effect.gen(function* () {
    const bearer = bearerOf(request)
    if (bearer !== undefined) {
      return yield* merchantForKey(env.DB, "secret", bearer)
    }
    const token = cookieOf(request, sessionCookieName)
    if (token === undefined) {
      return undefined
    }
    return yield* sessionMerchant(env.DB, token, yield* nowIso)
  })

const declaredKindOf = (contentType: string): string =>
  contentType === "" ? "an unknown format" : contentType

const uploadImage = (
  request: Request,
  env: Env,
  { merchantId, mode }: MerchantKey,
  productId: ProductId
): Effect.Effect<Response, DomainError> =>
  Effect.gen(function* () {
    const product = yield* findProduct(env.DB, merchantId, productId)
    if (product === undefined || product.mode !== mode) {
      return yield* Effect.fail(new ProductNotFound({ productId }))
    }
    const rows = yield* imageRowsOf(env.DB, productId)
    if (rows.length >= productImageLimit) {
      return yield* Effect.fail(
        new ValidationFailed({
          issues: [
            {
              path: ["images"],
              message: `keeps at most ${productImageLimit} pictures; remove one first`
            }
          ]
        })
      )
    }
    const form = yield* Effect.tryPromise({
      try: () => request.formData(),
      catch: () =>
        new ValidationFailed({ issues: [{ path: ["file"], message: "must be sent as a form field" }] })
    })
    const entry = form.get("file")
    if (entry === null || typeof entry === "string" || entry.size === 0) {
      return yield* Effect.fail(
        new ValidationFailed({ issues: [{ path: ["file"], message: "is missing" }] })
      )
    }
    if (entry.size > maxImageBytes) {
      return yield* Effect.fail(new ImageTooLarge({ bytes: entry.size, maxBytes: maxImageBytes }))
    }
    const bytes = new Uint8Array(yield* Effect.promise(() => entry.arrayBuffer()))
    const kind = sniffImage(bytes)
    if (kind === undefined) {
      return yield* Effect.fail(new ImageTypeNotAllowed({ kind: declaredKindOf(entry.type) }))
    }
    const key = mediaKeyOf(merchantId, productId, crypto.randomUUID(), extensionOf(kind))
    yield* putImage(env.MEDIA, key, stripMetadata(kind, bytes), contentTypeOf(kind))
    const url = mediaUrlOf(key)
    const urls = [...rows.map((row) => row.url), url]
    yield* replaceProductImages(env.DB, productId, urls, yield* nowIso)
    return jsonResponse({ url }, 201)
  })

/**
 * `POST /v1/products/:id/images` takes one picture as multipart form data. It
 * is the one route outside the shared API definition, because a Worker has no
 * filesystem for the platform's buffered multipart decoder.
 */
export const handleProductImageUpload = async (
  request: Request,
  env: Env
): Promise<Response | undefined> => {
  if (request.method !== "POST") {
    return undefined
  }
  const matched = productPath.exec(new URL(request.url).pathname)
  if (matched === null) {
    return undefined
  }
  const traceId = request.headers.get("x-request-id") ?? crypto.randomUUID()
  const decoded = Schema.decodeUnknownOption(ProductId)(matched[1] ?? "")
  if (Option.isNone(decoded)) {
    return failureResponse(
      new ValidationFailed({ issues: [{ path: ["id"], message: "is not a product id" }] }),
      traceId
    )
  }
  const seller = await Effect.runPromise(sellerOfRequest(request, env))
  if (seller === undefined) {
    return failureResponse(new Unauthorized(), traceId)
  }
  return Effect.runPromise(
    uploadImage(request, env, seller, decoded.value).pipe(
      Effect.catch((error) => Effect.succeed(failureResponse(error, traceId))),
      Effect.catchCause(() => Effect.succeed(jsonResponse(toInternalError(traceId), 500)))
    )
  )
}

const notFound = (): Response => new Response("Not found", { status: 404, headers: asDeclared })

const mediaResponse = async (request: Request, object: R2ObjectBody): Promise<Response> => {
  const headers = new Headers(asDeclared)
  object.writeHttpMetadata(headers)
  headers.set("etag", object.httpEtag)
  headers.set("cache-control", object.httpMetadata?.cacheControl ?? imageCacheControl)
  return new Response(request.method === "HEAD" ? null : object.body, { headers })
}

/** A product picture is public and never changes under its key, so it caches for a year. */
export const handleMediaRead = async (request: Request, env: Env): Promise<Response | undefined> => {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return undefined
  }
  const pathname = new URL(request.url).pathname
  if (!pathname.startsWith(mediaPath)) {
    return undefined
  }
  const key = pathname.slice(mediaPath.length)
  if (key.length === 0 || key.includes("..")) {
    return notFound()
  }
  const traceId = request.headers.get("x-request-id") ?? crypto.randomUUID()
  return Effect.runPromise(
    readImage(env.MEDIA, key).pipe(
      Effect.flatMap((object) => (object === null ? Effect.succeed(notFound()) : Effect.promise(() => mediaResponse(request, object)))),
      Effect.catchCause(() => Effect.succeed(jsonResponse(toInternalError(traceId), 500)))
    )
  )
}
