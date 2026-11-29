import { Context } from "effect"
import { HttpApiMiddleware, HttpApiSecurity } from "effect/http-api"
import type { MerchantId } from "@zepay/domain"
import { UnauthorizedError } from "./errors.ts"
import type { ApiKeyMode } from "./wire.ts"

export class CurrentMerchant extends Context.Service<CurrentMerchant, MerchantId>()("zepay/api/CurrentMerchant") {}

export class CurrentKeyMode extends Context.Service<CurrentKeyMode, ApiKeyMode>()("zepay/api/CurrentKeyMode") {}

export class MerchantAuth extends HttpApiMiddleware.Service<
  MerchantAuth,
  { provides: CurrentMerchant | CurrentKeyMode }
>()("ZepayMerchantAuth", {
  error: UnauthorizedError,
  security: { merchantKey: HttpApiSecurity.bearer }
}) {}

export class PublishableKeyAuth extends HttpApiMiddleware.Service<
  PublishableKeyAuth,
  { provides: CurrentMerchant | CurrentKeyMode }
>()("ZepayPublishableKeyAuth", {
  error: UnauthorizedError,
  security: { publishableKey: HttpApiSecurity.bearer }
}) {}

export class OperatorAuth extends HttpApiMiddleware.Service<OperatorAuth>()("ZepayOperatorAuth", {
  error: UnauthorizedError,
  security: { operatorToken: HttpApiSecurity.bearer }
}) {}
