# West African providers: API facts

Checked against each provider's public docs on 2026-11-30. Adapters follow these facts. Anything marked
"unconfirmed" must be verified in the provider's sandbox before a live key is turned on.

## pawaPay (mobile money, 20+ African markets)

- Base: sandbox `https://api.sandbox.pawapay.io`, live `https://api.pawapay.io`. Auth `Authorization: Bearer <api token>`.
- Start: `POST /v2/deposits` with `depositId` (UUID v4, 36 chars, idempotent), `amount` (string, major units,
  no trailing zeros in decimals: `"15"`, `"100.5"`), `currency`, `payer: { type: "MMO", accountDetails: { phoneNumber, provider } }`,
  optional `clientReferenceId`, `customerMessage` (4–22 chars, letters, digits, spaces).
  - `phoneNumber` is digits only, with the country code, no `+`.
  - Answer `status`: `ACCEPTED` | `REJECTED` | `DUPLICATE_IGNORED`. Validation failures come back as HTTP 200 with `REJECTED` and
    `failureReason { failureCode, failureMessage }`. Read the body, not only the HTTP code.
  - HTTP 500 has no `status`. Do not fail the attempt; read the status, and treat it as failed only on `NOT_FOUND`.
- Status: `GET /v2/deposits/{depositId}` returns `{ status: "FOUND" | "NOT_FOUND", data }`.
  - `data.status`: `ACCEPTED`, `PROCESSING`, `IN_RECONCILIATION` (pending), `COMPLETED`, `FAILED` (final).
- Deposit failure codes: `PAYER_NOT_FOUND`, `PAYMENT_NOT_APPROVED`, `PAYER_LIMIT_REACHED`, `WALLET_LIMIT_REACHED`, `INSUFFICIENT_BALANCE`,
  `PAYMENT_IN_PROGRESS`, `UNSPECIFIED_FAILURE`, `UNKNOWN_ERROR`.
- Start failure codes: `INVALID_PHONE_NUMBER`, `INVALID_AMOUNT`, `AMOUNT_OUT_OF_BOUNDS`, `INVALID_CURRENCY`, `INVALID_PROVIDER`,
  `PROVIDER_TEMPORARILY_UNAVAILABLE`, `DEPOSITS_NOT_ALLOWED`, `AUTHENTICATION_ERROR`, `AUTHORISATION_ERROR`, `INVALID_INPUT`, …
- Refund: `POST /v2/refunds` with `refundId` (UUID), `depositId`, `amount`, `currency`. Answer `status` as for deposits.
  Failure codes include `INVALID_STATE`, `DEPOSIT_ALREADY_REFUNDED`, `AMOUNT_TOO_LARGE`, `REFUND_IN_PROGRESS`.
  Refund status: `GET /v2/refunds/{refundId}` (unconfirmed path, same shape as deposits).
- Callback: POST of the final deposit (`depositId`, `status`, `failureReason`, …). When signed callbacks are on, it carries
  RFC 9421 headers (`Content-Digest` sha-512, `Signature`, `Signature-Input`, ECDSA P-256 SHA-256, DER). Public keys:
  `GET /v2/public-key/http` → `[{ id, key (PEM) }]`. Whatever the signature says, confirm with `GET /v2/deposits/{id}`.
- Provider codes (examples): `MTN_MOMO_BEN`, `MOOV_BEN` (XOF, Benin); `MTN_MOMO_CIV`, `ORANGE_CIV`, `MOOV_CIV`, `WAVE_CIV` (XOF);
  `MTN_MOMO_GHA`, `AIRTELTIGO_GHA`, `VODAFONE_GHA` (GHS); `MTN_MOMO_CMR` (XAF); `MTN_MOMO_NGA` (NGN); `MPESA_KEN` (KES);
  `MTN_MOMO_RWA` (RWF); `MTN_MOMO_ZMB` (ZMW); `ORANGE_BFA` (XOF, needs a pre-authorisation code); `WAVE_SEN` (XOF, redirect).

## FedaPay (Benin, Togo, Côte d'Ivoire, Senegal, Niger, Guinea; mobile money and cards)

- Base: sandbox `https://sandbox-api.fedapay.com/v1`, live `https://api.fedapay.com/v1`. Auth `Authorization: Bearer <secret key>`.
- Start: `POST /transactions` with `description`, `amount` (integer, whole units), `currency: { iso: "XOF" }`, optional
  `callback_url`, `merchant_reference` (unique), `custom_metadata`, `customer { email, firstname, lastname, phone_number { number, country } }`.
  Answer: the transaction object (`id`, `reference`, `status`, …). Do not assume a wrapper; decode both a bare object and `{ "v1/transaction": … }`.
- Hosted page: `POST /transactions/{id}/token` → `{ token, url }`. `url` is the payment page (cards, and every method).
- Mobile money without a redirect: `POST /transactions/{mode}` with `{ token, phone_number? { number, country } }`.
  Modes: Benin `mtn_open`, `moov`, `sbin` (Celtiis); Togo `moov_tg`, `togocel`; Côte d'Ivoire `mtn_ci`; Guinea `mtn_open_gn`;
  Niger `airtel_ne`; Senegal `free_sn`. The answer is not the final status; read the transaction.
- Status: `GET /transactions/{id}`. `status`: `pending`, `approved`, `declined`, `canceled`, `refunded`, `transferred`, `expired`.
  `approved` and `transferred` are paid. `declined` and `canceled` (for example insufficient funds) are declines. `expired` fails.
- Refund: no public API endpoint (dashboard only). The adapter refuses refunds.
- Webhook: header `X-FEDAPAY-SIGNATURE: t=<unix>,s=<hex>[,s=<hex>]`. Signature is hex HMAC-SHA256 of `"<t>.<raw body>"` with the
  endpoint secret. Accept if any `s` matches (constant time) and `|now − t| ≤ 300 s`. Event `name`: `transaction.approved`,
  `transaction.declined`, `transaction.canceled`, `transaction.updated`, …

## FeexPay (Benin, Togo, Côte d'Ivoire, Senegal, Congo; mobile money and cards)

- Base: sandbox `https://sandbox-api.feexpay.me`, live `https://api-v2.feexpay.me`. Auth `Authorization: Bearer <api key>`
  (live `fp_…`, sandbox `test_key_…`). Every request carries the `shop` id.
- Mobile money: `POST /api/transactions/public/requesttopay/{network}` with `amount` (integer), `phoneNumber` (country code, digits),
  `shop`, optional `description` (≤ 40 chars), `first_name`, `last_name`, `email`, `callback_info`, `return_url`/`cancel_url` (Wave and Orange).
  Networks: `mtn`, `moov`, `celtiis_bj` (Benin); `mtn_ci`, `moov_ci`, `wave_ci`, `orange_ci` (Côte d'Ivoire); `mtn_cg` (Congo, XAF);
  `wave_sn`, `orange_sn`, `free_sn` (Senegal); `togocom_tg`, `moov_tg` (Togo).
  Answer `{ reference, status: PENDING | SUCCESSFUL | FAILED, message, payment_url? }`. Wave and Orange may return a `payment_url`.
- Idempotency: header `Idempotency-Key: <UUID>` on POST. Same key and body replays; different body → 422 `IDEMPOTENCY_PAYLOAD_MISMATCH`;
  in progress → 409 `IDEMPOTENCY_IN_PROGRESS`.
- Card: `POST /api/transactions/public/requesttopay/init` with `shop`, `amount` (string), `currency`, `first_name`, `last_name`, `email`,
  `phoneNumber`, `city`, `zip`, `country`, optional `description`, `callback_info`. Answer has `payment_url` and `expires_at`. Needs KYB.
- Status: `GET /api/transactions/public/single/status/{reference}` → `status` `PENDING` (also "IN PENDING STATE"), `SUCCESSFUL`, `FAILED`,
  with `reason` (for example `LOW_BALANCE_OR_PAYEE_LIMIT_REACHED_OR_NOT_ALLOWED`, `PAYER_NOT_FOUND`).
- Errors: `{ statusCode, message, code? }`. 401 `UNAUTHORIZED`, 401 `API_KEY_BLOCKED`, 429 `RATE_LIMIT_EXCEEDED`, 503 `NETWORK_UNAVAILABLE`,
  502 provider error, 404 `NOT_FOUND`. Limits 100 to 2,000,000 XOF.
- Refund: none (payouts only). The adapter refuses refunds.
- Webhook: headers `x-feexpay-timestamp`, `x-feexpay-delivery-id`, `x-feexpay-event`, `x-feexpay-signature: v1=<hex>[,v1=<hex>]`.
  Signature is hex HMAC-SHA256 of `"<timestamp>.<delivery id>.<raw body>"` with the `fxp_whsec_…` secret. Window 5 minutes.
  Body: `reference`, `status`, `amount`, `reason`, `callback_info`, …

## PayPlus Africa (Benin, Togo, Burkina Faso, Côte d'Ivoire; hosted page for mobile money and cards)

- Base: `https://app.payplus.africa`. Headers `Apikey: <api key>`, `Authorization: Bearer <token>`. The test platform URL is
  unconfirmed, so the base URL is a setting.
- Start (hosted page): `POST /pay/v01/redirect/checkout-invoice/create` with
  `{ commande: { invoice: { items[{name, description, quantity, unit_price, total_price}], total_amount, devise: "xof", description },
  store: { name, website_url }, actions: { cancel_url, return_url, callback_url }, custom_data } }`.
  Answer `{ response_code ("00" is success), token, response_text (the page URL), description, customdata }`.
- Mobile money without a redirect (live only): `POST /pay/v01/straight/checkout-invoice/create`, same body plus
  `invoice.customer` (phone, `22997761182`) and `invoice.otp` (Orange only).
- Status: `POST /pay/v01/redirect/checkout-invoice/confirm/?invoiceToken=<token>` → `description`: `pending`, `completed`, `notcompleted`.
- Refund: none. The adapter refuses refunds.
- Callback: POST to `callback_url`, no documented signature. The adapter never trusts the body; it reads the token and asks the status endpoint.

## KkiaPay (Benin, Côte d'Ivoire, Togo, Senegal, Niger; mobile money, cards, wallet)

KkiaPay has no server call to start a payment. Its portal is a widget that the Zepay payment page opens (business rule 21).

- Widget: script `https://cdn.kkiapay.me/k.js`. `openKkiapayWidget({ amount, key (public key), sandbox, phone, name, email,
  paymentmethod: "momo" | "card" | "wallet", countries, partnerId, data, theme, position })`.
  `addSuccessListener(response => …)` gives an object with the `transactionId`. Failure listener and payload shape are unconfirmed:
  treat closing the widget without success as "not paid yet".
- Server: live `https://api.kkiapay.me`, sandbox `https://api-sandbox.kkiapay.me`. Headers `X-API-KEY` (public), `X-PRIVATE-KEY`, `X-SECRET-KEY`.
  - Verify: `POST /api/v1/transactions/status` with `{ transactionId }` → `status` (`SUCCESS`, `FAILED`, …), `amount`, `fees`,
    `source` (`MOBILE_MONEY`, `CARD`, `WALLET`), `reason`, `failureCode`, `failureMessage`, `partnerId`, `transactionId`, `performedAt`.
  - Refund: `POST /api/v1/transactions/revert` with `{ transactionId }`. Full refund only, mobile money only, fees not returned.
- Never trust the browser: the shopper's page only hands Zepay a `transactionId`. Zepay verifies it with the private key, checks the
  amount, and binds a `transactionId` to one attempt at most.
- Currency XOF only. Amounts are whole francs.
- Webhook: header `x-kkiapay-secret` carries the dashboard hash secret (compare in constant time). Body: `transactionId`, `isPaymentSucces`,
  `event` (`transaction.success` | `transaction.failed`), `partnerId`, `amount`, `failureCode`. Always re-verify with the status call.
- Sandbox test numbers (MTN Benin): `61000000` success, `61000001` processing error, `61000002` insufficient funds, `61000003` declined.
