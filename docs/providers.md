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

## KkiaPay (Benin, Côte d'Ivoire, Togo, Senegal, Niger; mobile money)

The public docs only show the widget, which Zepay does not use (business rule 21). The server API below comes from KkiaPay's own
JS SDK (github.com/kkiapay/js-sdk, `lib/functions.js`), which calls it directly. Verify it in the sandbox before live use.

- Base: live `https://api.kkiapay.me`, sandbox `https://api-sandbox.kkiapay.me`.
- Start a mobile money debit: `POST /api/v1/payments/request`, header `x-api-key: <public key>`, JSON body
  `{ phoneNumber ("22967434270"), amount (whole XOF), firstname, lastname, email, contact, callback, partnerId, stateData }`.
  - `contact` is a channel id from `GET /api/v1/utils/claimchannel` (same header). The SDK claims one before each request.
  - `partnerId` is ours: send the attempt id, it comes back in the webhook.
  - HTTP 200 means the request reached the shopper's phone. Non-200 carries `{ status, reason }` (`failureCode` = `status`).
  - The final result arrives by webhook (and on the SDK's socket, which Zepay does not use): `isPaymentSucces`, `transactionId`,
    `account`, `failureCode` (`processing_error` = busy or a request already pending, `insufficient_fund`), `failureMessage`.
- Verify: `POST /api/v1/transactions/status` with `{ transactionId }`, headers `X-API-KEY`, `X-PRIVATE-KEY`, `X-SECRET-KEY`.
  Answer: `status` (`SUCCESS`, `FAILED`, …), `amount`, `fees`, `source`, `reason`, `failureCode`, `failureMessage`, `partnerId`, `transactionId`.
- Refund: `POST /api/v1/transactions/revert` with `{ transactionId }`. Full refund only, fees not returned.
- Webhook: header `x-kkiapay-secret` carries the dashboard hash secret (constant-time compare). Body: `transactionId`, `isPaymentSucces`,
  `event` (`transaction.success` | `transaction.failed`), `partnerId`, `amount`, `failureCode`, `failureMessage`.
- Currency XOF only. Sandbox numbers (MTN Benin): `61000000` success, `61000001` processing error, `61000002` insufficient funds,
  `61000003` declined. Moov: `68000000` to `68000003`.

## Payouts and history (for payouts and reconciliation)

### pawaPay payouts
- `POST /v2/payouts` with `payoutId` (UUID), `amount` (string, as deposits), `currency`,
  `recipient: { type: "MMO", accountDetails: { phoneNumber, provider } }`, optional `clientReferenceId`, `customerMessage`.
  Answer `status`: `ACCEPTED` | `REJECTED` | `DUPLICATE_IGNORED`, with `failureReason` when rejected.
- `GET /v2/payouts/{payoutId}` → `{ status: FOUND | NOT_FOUND, data }`. `data.status`: `ACCEPTED`, `ENQUEUED`, `PROCESSING`,
  `IN_RECONCILIATION`, `COMPLETED`, `FAILED`.
- Failure codes: `PAWAPAY_WALLET_OUT_OF_FUNDS`, `RECIPIENT_NOT_FOUND`, `WALLET_LIMIT_REACHED`, `MANUALLY_CANCELLED`,
  `UNSPECIFIED_FAILURE`, `UNKNOWN_ERROR`; at start also `PAYOUTS_NOT_ALLOWED`, `INVALID_PHONE_NUMBER`, `INVALID_AMOUNT`,
  `AMOUNT_OUT_OF_BOUNDS`, `PROVIDER_TEMPORARILY_UNAVAILABLE`, auth codes.
- pawaPay returns no fee on deposits or payouts.

### FeexPay payouts
- Benin MTN and Moov: `POST /api/payouts/public/transfer/global` with `phoneNumber`, `amount` (min 50), `shop`, `network` ("MTN" | "MOOV"),
  `motif` (≤ 30 chars, letters and digits), optional `callback_info`. Other channels: `/api/payouts/public/{mtn_ci | moov_ci | celtiis_bj |
  wave_ci | wave_sn | orange_sn | free_sn | mtn_cg}` (same body without `network`).
  Answer `{ reference, status: "PENDING", message, amount, … }`. Header `Idempotency-Key` as for payins.
- Status (mandatory before calling it final): `GET /api/payouts/status/public/{reference}` → `status` `PENDING` | `SUCCESSFUL` | `FAILED`, `reason`.
- FeexPay returns no fee field.

### FeexPay history
- `POST /api/transactions/history` with `start_date`, `end_date` (YYYY-MM-DD, ≤ 31 days), `shop`, optional `type` (PAYIN | PAYOUT | ALL),
  `status`, `reseau`. Answer `{ success, total, data: [{ reference, type, status, amount, reseau, phone_number,
  financial_transaction_id, custom_id, callback_info, reason, date }] }`, at most 500 rows (split the range when `total` > 500).

### Fees reported by providers (others report none)
- FedaPay transaction: `fees`, `commission`, `amount_debited`, `amount_transferred`.
- KkiaPay status: `fees`.
- Paystack verify: `fees`. Flutterwave verify: `app_fee`. Stripe: `balance_transaction.fee` (needs `expand[]=balance_transaction`).

## Checkout.com host

Each merchant has its own host: `https://{prefix}.api.checkout.com` live and `https://{prefix}.api.sandbox.checkout.com` in
the sandbox. The prefix is the first eight characters of the client ID without `cli_`. The client ID differs between live and
sandbox, and an owner or admin finds it in the Checkout.com Dashboard under Settings, Account structure. A wrong host answers
403 with `error_type: base_url_invalid`. Read on 2026-12-26:
https://www.checkout.com/docs/developer-resources/api/api-endpoints

- The merchant pastes the client ID. A key that starts with `sk_sbox_` or `sk_test_` belongs to the sandbox host, any other to live, and Zepay refuses one in the wrong mode.
- New accounts must give the client ID. An account saved before it was asked for still uses `https://api.sandbox.checkout.com`.
  The docs no longer list that host.

## Adyen host

Test calls go to `https://checkout-test.adyen.com/v71`. Live calls go to the merchant's own host,
`https://{prefix}-checkout-live.adyenpayments.com/checkout/v71`. The prefix looks like `1797a841fbb37ca7-AdyenDemo`, and the
merchant finds it in the live Customer Area under Developers, API URLs, Prefix. Read on 2026-12-26:
https://docs.adyen.com/development-resources/live-endpoints/

- The mode decides: an account made in test uses the test host, and one made in live must give the prefix.
- Adyen's pages do not say how to tell a live key from a test key by its text, so a key from the wrong side is refused by Adyen itself.

## Key checks

One authenticated read that moves no money, made before keys are saved and when a
connector account is tested (`checkKeys` on each adapter). A 401 or 403 is a
refused key. Read on 2026-12-26.

| Provider | Call | Source |
|---|---|---|
| Stripe | `GET /v1/balance` | https://docs.stripe.com/api/balance/balance_retrieve |
| Paystack | `GET /balance` | https://paystack.com/docs/v2/api/balance |
| Flutterwave | `GET /v3/balances` | https://developer.flutterwave.com/api/misc/get-all-wallet-balances |
| Adyen | `POST /v71/paymentMethods` with `merchantAccount` (creates nothing) | https://docs.adyen.com/api-explorer/Checkout/71/post/paymentMethods |
| Checkout.com | `GET /payments?reference=…&limit=1`; a 404 only says no payment matches | https://api-reference.checkout.com/tag/Payments/ and https://www.checkout.com/docs/payments/manage-payments/get-a-list-of-payments |
| FedaPay | `GET /v1/balances` | https://docs.fedapay.com/api-reference/balances/get-all |
| pawaPay | `GET /v2/wallet-balances` | https://docs.pawapay.io/v2/api-reference/finances/wallet-balances |
| FeexPay | `GET /api/balance/public/getByShop/{shop}` | https://docs.feexpay.me |
| KkiaPay | none | https://docs.kkiapay.me/llms.txt lists no server read for a balance or a key |
| PayPlus Africa | none | its documentation could not be reached, so no read is assumed |
| Simulator | always passes | |

A Stripe restricted key without permission to read the balance is answered 403
and is refused.

## Disputes

Four adapters read disputes, checked against each provider's documentation on 27 December 2026 (Paystack: its published API schema, because its webhook page shows no example). The provider only sends them when they are switched on for the webhook that points to Zepay:

- **Stripe**: `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`. https://docs.stripe.com/api/disputes/object
- **Adyen**: the standard webhook sends them. Turn on "Include the originalReference for CHARGEBACK_REVERSED events" and "Include the dispute category", or a dispute the seller wins cannot be matched. https://docs.adyen.com/risk-management/disputes-api/dispute-notifications
- **Checkout.com**: the `dispute_*` events of the workflow. https://www.checkout.com/docs/developer-resources/event-notifications/event-types/dispute_received
- **Paystack**: `charge.dispute.create`, `charge.dispute.remind`, `charge.dispute.resolve`. https://paystack.com/docs/payments/webhooks/

Flutterwave's dispute events are not read: no public description of them was found.
