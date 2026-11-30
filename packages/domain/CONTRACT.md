# @zepay/domain contract

`@zepay/domain` is the single source of truth for money, ids, payment values and
the error taxonomy. Import from the package root. Do not redefine any of these
shapes in another package.

Every schema is an Effect `Schema`. Decoded values carry `bigint` amounts,
branded ids and `DateTime.Utc` timestamps. Encoded values are the JSON forms
described below.

## Money

```ts
interface Money {
  readonly currency: CurrencyCode // "NGN" | "GHS" | "KES" | "ZAR" | "XOF" | "XAF" | "EUR" | "USD" | "GBP" | "JPY" | "KWD"
  readonly amount: bigint // minor units, signed
}
```

`amount` is always integer minor units. `CurrencyCode` is a closed ISO-4217 table
with a per-currency exponent: `XOF` and `JPY` 0, most 2, `KWD` 3. Use
`exponentOf(code)` to read it.

**JSON form.** `amount` is a base-10 string, never a JSON number. JSON numbers are
IEEE doubles, so a number would silently lose precision above 2^53. The string
survives any bigint exactly.

```json
{ "currency": "NGN", "amount": "1050" }
```

```ts
const encoded = Schema.encodeSync(Money)(money) // { currency: "NGN", amount: "1050" }
const decoded = Schema.decodeSync(Money)(encoded) // { currency: "NGN", amount: 1050n }
```

Helpers, all pure and total:

| Function | Signature | Returns `None` when |
| --- | --- | --- |
| `makeMoney` | `(amount: bigint, currency: CurrencyCode) => Money` | never |
| `zero` | `(currency: CurrencyCode) => Money` | never |
| `isZero` | `(money: Money) => boolean` | never |
| `add` | `(left: Money, right: Money) => Option<Money>` | currencies differ |
| `subtract` | `(left: Money, right: Money) => Option<Money>` | currencies differ, or the result would be negative |
| `compare` | `(left: Money, right: Money) => Option<Ordering>` | currencies differ |
| `sum` | `(amounts: ReadonlyArray<Money>) => Option<Money>` | the list is empty or mixes currencies |
| `toMinor` | `(major: string, currency: CurrencyCode) => Option<bigint>` | bad decimal input, or more fraction digits than the exponent allows |
| `fromMinor` | `(minor: bigint, currency: CurrencyCode) => string` | never |

`Ordering` is `-1 | 0 | 1`. None of these throw and none float.

## Ids

Format: `prefix_` followed by a 26-character uppercase Crockford base32 ULID,
`pay_01ARZ3NDEKTSV4RRFFQ69G5FAV`. The first 48 bits are the creation time in
milliseconds, the remaining 80 bits are entropy. Lexicographic order equals
creation order. The first body character is `0` to `7`.

| Schema | Prefix | Brand |
| --- | --- | --- |
| `PaymentId` | `pay_` | `PaymentId` |
| `AttemptId` | `att_` | `AttemptId` |
| `RefundId` | `ref_` | `RefundId` |
| `MerchantId` | `mer_` | `MerchantId` |
| `ConnectorAccountId` | `ca_` | `ConnectorAccountId` |
| `TokenId` | `tok_` | `TokenId` |
| `EventId` | `evt_` | `EventId` |
| `WebhookId` | `whk_` | `WebhookId` |
| `ApiKeyId` | `key_` | `ApiKeyId` |

Parse and brand with the schema itself. There is no second parser.

```ts
const id = Schema.decodeSync(PaymentId)("pay_01ARZ3NDEKTSV4RRFFQ69G5FAV")
const maybe = Schema.decodeUnknownOption(PaymentId)(input) // Option<PaymentId>
```

Generate with the `IdGenerator` service. It reads `Clock` and `Random` from the
Effect context, so tests provide deterministic implementations. The service has
one method per prefix: `paymentId()`, `attemptId()`, `refundId()`,
`merchantId()`, `connectorAccountId()`, `tokenId()`, `eventId()`,
`webhookId()`, `apiKeyId()`.

```ts
const ids = yield * IdGenerator
const paymentId = yield * ids.paymentId() // Effect<PaymentId>
const live = IdGenerator.layer // Layer<IdGenerator>
```

No domain code calls `Date.now()` or `Math.random()`.

## Timestamps

`Timestamp` is `Schema.DateTimeUtcFromString`. Decoded values are
`DateTime.Utc`, encoded values are ISO-8601 UTC strings.

## Tagged unions

Every closed union on the domain side uses Effect's `_tag` discriminant, for
example `{ _tag: "card", token }` or `{ _tag: "ConnectorDeclined" }`. Wire mapping
in `packages/api-spec` may rename the discriminant, but the domain shape stays
`_tag`. Do not add a second tagged union for the same concept.

## Error taxonomy

All failures are `Schema.TaggedError` classes in two closed unions, combined in
`DomainError`.

`ConnectorError` (`packages/domain/src/errors/connector.ts`):

| Tag | Fields |
| --- | --- |
| `ConnectorDeclined` | `declineCode: DeclineCode`, `rawCode: string`, `rawMessage: string` |
| `ConnectorTimeout` | none |
| `ConnectorUnavailable` | `status: number` |
| `ConnectorRateLimited` | `retryAfterMs: number` |
| `ConnectorAuthFailed` | none |
| `ConnectorInvalidRequest` | `field?: string` |
| `ConnectorUnexpectedResponse` | `status: number`, `bodySnippet: string` |

`PaymentError` (`packages/domain/src/errors/payment.ts`):

| Tag | Fields |
| --- | --- |
| `InvalidTransition` | `from: string`, `to: string` |
| `IdempotencyConflict` | `key: string` |
| `AmountExceedsCapturable` | `requested: Money`, `capturable: Money` |
| `PaymentNotFound` | `paymentId: PaymentId` |
| `NoEligibleConnector` | none |
| `AllConnectorsFailed` | `attempts: NonEmptyArray<{ connectorAccountId: ConnectorAccountId, error: ConnectorError }>` |
| `VaultTokenInvalid` | `token: string` |
| `MerchantNotFound` | none |
| `Unauthorized` | none |
| `Forbidden` | none |
| `ValidationFailed` | `issues: NonEmptyArray<{ path: Array<string>, message: string }>` |
| `RateLimited` | none |

`DeclineCode` is the closed enum in `connector.ts`. An adapter maps every PSP
response to one `ConnectorError` and never invents a tag. `InvalidTransition.from`
and `to` carry `PaymentState` values; the error modules stay independent of the
payment value modules so they can be imported from anywhere.

Derived functions, pure and exhaustive:

```ts
isRetryable(error: DomainError): boolean
isRetryableDecline(code: DeclineCode): boolean
toPublicCode(error: DomainError): PublicCode // stable snake_case wire code
httpStatus(error: DomainError): HttpStatus
```

`retryable` is true for `ConnectorTimeout`, `ConnectorUnavailable`,
`ConnectorRateLimited`, `ConnectorUnexpectedResponse` and `RateLimited`, and for
`ConnectorDeclined` only when `declineCode` is `processing_error`. Routing and
the cascade retry only retryable errors, and `AllConnectorsFailed` is terminal.

HTTP mapping: declines 402, timeouts 504, unavailable 503, rate limits 429,
connector auth failures, invalid requests and unexpected responses 502,
transition and idempotency conflicts 409, validation and capture amount 422,
missing payment or merchant 404, auth 401, forbidden 403.

`errorTaxonomy` lists every tag with its kind, public code, HTTP status and
retryable flag, in a stable order. `renderErrorsMarkdown()` writes
`docs/errors.md`. Run `pnpm errors:docs` after touching the taxonomy; a vitest
test fails when the checked-in file drifts.

## Payment values

States, capture modes, refund states and attempt results are closed literals in
`payments/states.ts`.

```ts
PaymentState = "requires_payment_method" | "requires_confirmation" | "processing"
  | "requires_action" | "requires_capture" | "partially_captured"
  | "recovering" | "succeeded" | "failed" | "canceled"
CaptureMode = "automatic" | "manual"
RefundState = "pending" | "succeeded" | "failed"
AttemptResult = "pending" | "authorized" | "captured" | "declined" | "failed" | "canceled"
```

`PaymentMethod` is a tagged union: `card { token: TokenId }`,
`mobile_money { provider: "mtn" | "orange" | "mpesa", phoneNumber }`,
`bank_transfer { bankCode? }`, `wallet_redirect { provider }`.

`NextAction` is a tagged union: `redirect_to_url { url, returnUrl? }`,
`display_otp { message }`, `await_mobile_confirmation { message }`.

`RoutingDecision` is the only routing shape:

```ts
{
  strategy: "only_eligible" | "rule" | "volume_split" | "bandit"
  ruleId?: string
  reason: string
  candidates: NonEmptyArray<{ connectorAccountId: ConnectorAccountId, score: number, reason: string }>
}
```

`PaymentAttempt` carries `id`, `intentId`, `connectorAccountId`, `result`, an
optional `routingDecision`, an optional `nextAction`, an optional `ConnectorError`,
`createdAt` and `updatedAt`. `packages/core/src/routing` must produce this shape
and must not define its own.

`PaymentIntent` carries `id`, `merchantId`, `amount`, `captureMode`, `state`, an
optional `paymentMethod`, an optional `offSession` flag, an optional `recovery`
plan, `attempts`, an optional `description`, `metadata`, `createdAt` and
`updatedAt`.

`Recovery` carries `startedAt`, an optional `nextTryAt`, the `tries` made so
far (each an `at`, optional `connectorAccountId` and `declineCode`) and an
optional `stopReason` (`recovered`, `failed` or `canceled`).

`Refund` carries `id`, `intentId`, `amount`, `state`, an optional `reason`,
`createdAt` and `updatedAt`.

## Events

`PaymentEvent` is a closed union of immutable events. Every variant carries
`eventId`, `intentId`, `sequence` and `occurredAt`. The fold in a later unit
applies them in `sequence` order.

| Tag | Carries |
| --- | --- |
| `payment_created` | `merchantId`, `amount`, `captureMode`, optional `paymentMethod`, optional `description`, `metadata` |
| `payment_method_attached` | `paymentMethod` |
| `payment_confirmed` | envelope only |
| `action_required` | `nextAction` |
| `action_completed` | envelope only |
| `attempt_recorded` | `attempt`, the full attempt snapshot; emit on each attempt change and upsert by attempt id |
| `payment_authorized` | `amount`, the authorized amount |
| `payment_captured` | `amount`, the capture delta; the fold accumulates captures |
| `payment_failed` | `error: DomainError` |
| `recovery_scheduled` | `recovery`, the whole plan with its next try |
| `recovery_resumed` | envelope only; the planned try starts |
| `payment_recovered` | `amount`, the recovered capture delta; the fold accumulates captures |
| `payment_canceled` | optional `reason` |
| `refund_recorded` | `refund`, the full refund snapshot; emit on each refund change and upsert by refund id |

## Exported surface

Everything below is exported from `@zepay/domain`.

- Money: `CurrencyCode`, `currencies`, `currencyCodes`, `Currency`, `currencyOf`,
  `exponentOf`, `Money`, `MoneyEncoded`, `Ordering`, `makeMoney`, `zero`,
  `isZero`, `add`, `subtract`, `compare`, `sum`, `toMinor`, `fromMinor`.
- Ids: `idPrefixes`, `IdPrefix`, `Id`, and the nine `*Id` schemas and types,
  `IdGenerator`, `IdGeneratorShape`.
- Time: `Timestamp`.
- Errors: the nineteen classes, `ConnectorError`, `PaymentError`, `DomainError`,
  `DomainErrorTag`, `DeclineCode`, `declineCodes`, `ValidationIssue`,
  `AttemptFailure`, `PublicCode`, `HttpStatus`, `isRetryable`,
  `isRetryableDecline`, `toPublicCode`, `httpStatus`, `ErrorKind`,
  `ErrorTaxonomyEntry`, `errorTaxonomy`, `connectorErrorSamples`,
  `paymentErrorSamples`, `renderErrorsMarkdown`.
- Payments: `paymentStates`, `PaymentState`, `captureModes`, `CaptureMode`,
  `refundStates`, `RefundState`, `attemptResults`, `AttemptResult`,
  `mobileMoneyProviders`, `MobileMoneyProvider`, `PaymentMethod` and its four
  variants, `NextAction` and its three variants, `routingStrategies`,
  `RoutingStrategy`, `RoutingCandidate`, `RoutingDecision`, `PaymentAttempt`,
  `Refund`, `PaymentIntent`, `PaymentEvent` and its fourteen variants, `Recovery`,
  `RecoveryTry`, `RecoveryStopReason`.
