import { Schema } from "effect"
import { HttpApiEndpoint, HttpApiGroup } from "effect/http-api"
import { errorTaxonomy } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { requestErrors } from "./errors.ts"

export const TaxonomyErrorKind = Schema.Literals(["connector", "payment"])

export type TaxonomyErrorKind = typeof TaxonomyErrorKind.Type

export const ErrorTaxonomyEntry = Schema.Struct({
  tag: Schema.String,
  kind: TaxonomyErrorKind,
  code: Schema.String,
  httpStatus: Schema.Int,
  retryable: Schema.Boolean
})

export type ErrorTaxonomyEntry = typeof ErrorTaxonomyEntry.Type

export const ErrorTaxonomyResponse = Schema.Struct({
  errors: Schema.Array(ErrorTaxonomyEntry)
})

export type ErrorTaxonomyResponse = typeof ErrorTaxonomyResponse.Type

export const taxonomyResponse: ErrorTaxonomyResponse = {
  errors: errorTaxonomy.map((entry) => ({
    tag: entry.tag,
    kind: entry.kind,
    code: entry.code,
    httpStatus: entry.httpStatus,
    retryable: entry.retryable
  }))
}

export const ErrorsGroup = HttpApiGroup.make("errors")
  .add(
    HttpApiEndpoint.get("taxonomy", "/errors", {
      success: ErrorTaxonomyResponse,
      error: requestErrors
    })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
