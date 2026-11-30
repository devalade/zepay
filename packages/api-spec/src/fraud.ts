import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import { FraudRules } from "@zepay/domain"
import { MerchantAuth } from "./auth.ts"
import { MerchantNotFoundError, requestErrors, writeErrors } from "./errors.ts"
import { IdempotentHeaders } from "./wire.ts"

export const FraudGroup = HttpApiGroup.make("fraud")
  .add(
    HttpApiEndpoint.get("get", "/fraud_rules", {
      success: FraudRules,
      error: requestErrors
    }),
    HttpApiEndpoint.put("put", "/fraud_rules", {
      headers: IdempotentHeaders,
      payload: FraudRules.pipe(HttpApiSchema.asJson()),
      success: FraudRules,
      error: [MerchantNotFoundError, ...writeErrors]
    })
      .annotate(HttpApi.PayloadParseOptions, { onExcessProperty: "error" })
  )
  .prefix("/v1")
  .middleware(MerchantAuth)
