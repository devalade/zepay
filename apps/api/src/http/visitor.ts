import { Option, Schema } from "effect"
import type { HttpServerRequest } from "effect/http"

const EdgeRequest = Schema.Struct({
  cf: Schema.Struct({ country: Schema.NonEmptyString })
})

/** The country Cloudflare saw the request come from. A local run carries none. */
export const countryOf = (request: HttpServerRequest.HttpServerRequest): string | undefined =>
  Option.getOrUndefined(
    Option.map(Schema.decodeUnknownOption(EdgeRequest)(request.source), ({ cf }) => cf.country)
  )

/**
 * The internet address of whoever sent the request. Cloudflare sets the header
 * itself and replaces one a visitor sends; the Worker's request has no other
 * record of the address.
 */
export const addressOf = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const address = request.headers["cf-connecting-ip"]?.trim()
  return address === "" ? undefined : address
}
