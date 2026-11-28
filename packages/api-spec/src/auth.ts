import { Context } from "effect"
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api"
import type { MerchantId } from "@zepay/domain"
import { UnauthorizedError } from "./errors.ts"

export class CurrentMerchant extends Context.Service<CurrentMerchant, MerchantId>()("zepay/api/CurrentMerchant") {}

export class MerchantAuth extends HttpApiMiddleware.Service<
  MerchantAuth,
  { provides: CurrentMerchant }
>()("ZepayMerchantAuth", {
  error: UnauthorizedError,
  security: { merchantKey: HttpApiSecurity.bearer }
}) {}

export class PublishableKeyAuth extends HttpApiMiddleware.Service<
  PublishableKeyAuth,
  { provides: CurrentMerchant }
>()("ZepayPublishableKeyAuth", {
  error: UnauthorizedError,
  security: { publishableKey: HttpApiSecurity.bearer }
}) {}
