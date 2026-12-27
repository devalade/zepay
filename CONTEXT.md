# Zepay

Zepay is a payment orchestrator. A merchant sends every payment through one API,
and Zepay picks a payment provider, retries elsewhere when that is safe, and
reports one outcome in one error language. Zepay never holds money.

## Language

### Parties

**Platform operator**:
The person who runs a Zepay installation and creates merchants.
_Avoid_: admin user, superuser

**Merchant**:
A business that takes payments through Zepay.
_Avoid_: customer, client, tenant, account

**Shopper**:
The person who pays a merchant.
_Avoid_: customer, payer, user

**Provider**:
An outside payment company that moves the money (Stripe, Adyen, Checkout.com, Paystack, Flutterwave, pawaPay, FedaPay, FeexPay, PayPlus Africa). API facts per provider are in `docs/providers.md`.
_Avoid_: PSP, gateway, processor (in prose; "connector" is the code name)

**Provider account**:
One merchant's credentials and settings with one provider.
_Avoid_: connector account (in prose), integration, MID

**Simulator**:
A built-in fake provider that answers by fixed rules, for testing only.
_Avoid_: mock, sandbox provider

### Keys

**Secret key**:
A merchant's private key (`sk_test_…`, `sk_live_…`) for the full API; it never appears in a browser page.
_Avoid_: API token, password

**Publishable key**:
A merchant's public key (`pk_…`) that a checkout page may hold; it can only start a payment.
_Avoid_: public token

**Operator token**:
The platform operator's credential for creating merchants and keys.
_Avoid_: admin key, root key

### Payments

**Payment**:
One request to collect one amount, in one currency, from one shopper.
_Avoid_: transaction, charge, order, intent (in prose)

**Attempt**:
One try of a payment at one provider account.
_Avoid_: retry, call, request

**Amount**:
A whole number of the currency's smallest unit (kobo, cents), never a decimal.
_Avoid_: price, total

**Capture**:
Taking authorized money for real; it can be the full amount or part of it.
_Avoid_: settle, charge

**Authorization**:
The provider's hold on the shopper's funds before capture.
_Avoid_: pre-auth, reservation

**Cancel**:
Stopping a payment before any capture; a held authorization is released.
_Avoid_: void (in prose), abort, delete

**Refund**:
Returning captured money to the shopper, in full or in part.
_Avoid_: reversal, chargeback (that is a **dispute**)

**Next action**:
What the shopper must do before a payment can continue (open a link, enter a code, approve on their phone).
_Avoid_: challenge, step-up

**Payment method**:
How the shopper pays: card, mobile money, bank transfer, or wallet redirect.
_Avoid_: instrument, source

**Mobile money network**:
The shopper's mobile money operator (MTN, Moov, Orange, Wave, Celtiis, Togocom, Free, Airtel, M-Pesa). Each provider names it its own way.
_Avoid_: operator, correspondent, channel (in prose)

**Card token**:
A stand-in for a card's numbers, held in Zepay's vault (`tok_…`).
_Avoid_: card ID, saved card

### Routing

**Routing**:
Choosing which provider account gets an attempt.
_Avoid_: switching, dispatch

**Eligible account**:
A provider account that can take this payment: enabled, circuit breaker closed, and supporting the payment's method, currency and country. For mobile money the country is the one of the wallet's number; for every other method it is the seller's, because card providers take cards from anywhere. Routing only ever picks among eligible accounts.
_Avoid_: rule, split, route (merchants do not write routes)

**Success-rate learning**:
Preferring the provider account that has recently approved the most similar payments. Similar means the same method, currency, country, size and, for mobile money, the same network. A payment counts when it is paid or declined, never when the shopper was only asked, and a decline that comes from the shopper (no money, limit reached, wrong or expired card) says nothing about the provider.
_Avoid_: AI routing, bandit (in prose)

**Failover**:
Moving a payment to the next provider account after a failure that is safe to retry.
_Avoid_: cascade (in prose), fallback

**Circuit breaker**:
Taking a provider account out of routing for a while after it keeps failing.
_Avoid_: kill switch, disable

**Routing reason**:
The recorded answer to "why did this attempt go to this provider account".
_Avoid_: decision log

### Outcomes

**Decline**:
The shopper's bank or the provider refused the payment for a stated reason (insufficient funds, expired card).
_Avoid_: failure, error, rejection

**Provider failure**:
The provider could not answer properly (down, timed out, rate limited, bad credentials).
_Avoid_: decline

**Error code**:
The public, stable name of an outcome (`payment_declined`, `idempotency_conflict`), listed at `/v1/errors`.
_Avoid_: error message, status

**Retryable**:
True when trying again, possibly elsewhere, cannot charge the shopper twice and may succeed.
_Avoid_: transient, temporary

### Money records

**Ledger**:
Zepay's double-entry record of what each payment did to the merchant's money.
_Avoid_: balance sheet, accounting

**Event**:
An unchangeable record of one thing that happened to a payment.
_Avoid_: log line, history entry

**Webhook**:
A signed message Zepay sends to a merchant's server when a payment changes.
_Avoid_: callback, notification (a provider's message to Zepay is a **provider event**)

**Idempotency key**:
A merchant-chosen label that makes repeating the same request safe.
_Avoid_: request ID, dedupe key

### Selling

**Seller**:
A merchant who signed up on their own to sell products or subscriptions through Zepay.
_Avoid_: creator, vendor, user

**Product**:
Something a seller sells, once or on repeat.
_Avoid_: item, SKU, plan

**Price**:
One way to pay for a product, one-time or recurring with an interval (month or year), with an amount in one or more currencies.
_Avoid_: plan, tier, rate

**Currency price**:
The amount a seller sets for a price in one currency. Shoppers in that currency pay exactly this.
_Avoid_: override, local price, manual price

**Display currency**:
The currency a shopper sees and pays in, picked from their country and changeable by them.
_Avoid_: local currency, presentment currency (in prose)

**Exchange rate**:
The live rate used to convert a price into a currency the seller did not set.
_Avoid_: FX, conversion factor (in prose)

**Payment page**:
A public page for one product where a shopper picks a price and pays.
_Avoid_: storefront, payment link (in prose), checkout page

**Checkout**:
A product offered to one user of the merchant's own app, with the address to come back to. Its link opens the payment page. The payment starts only when the shopper presses Pay.

**User ID**:
The merchant's own name for a person in their app. Zepay stores it as given and never guesses that two are the same person.

**Access**:
The products a user can use now, because they bought them or are subscribed.
_Avoid_: entitlement, benefit

**Receipt**:
The one email a shopper gets when they have paid. In test mode it goes to the merchant's own address, whoever the shopper is.

### Subscriptions

**Subscription**:
A shopper's standing agreement to pay a recurring price every interval until it ends.
_Avoid_: membership, recurring payment

**Subscriber**:
A shopper with a subscription.
_Avoid_: member, customer

**Billing period**:
The span of time one subscription payment covers.
_Avoid_: cycle, term

**Renewal**:
The payment that starts the next billing period.
_Avoid_: rebill, recharge

**Renewal link**:
A link sent to a subscriber whose payment method cannot be charged automatically, to pay the next renewal.
_Avoid_: invoice link, reminder

**Grace period**:
The days after a missed renewal during which the subscription stays usable while payment is retried or awaited.
_Avoid_: dunning window

### Operations

**Provider fee**:
What a provider charges for one attempt, payout or refund. It is **reported** when the provider says it, and **estimated** from the provider account's fee schedule when it does not.
_Avoid_: MDR, commission (in prose)

**Fee schedule**:
A merchant's statement of what a provider account charges: a percentage plus a fixed amount per currency.
_Avoid_: pricing, rate card

**Cost per approval**:
All provider fees in a period divided by approved payments. The number routing can lower.
_Avoid_: effective rate

**Reconciliation**:
Checking every payment, refund and payout in Zepay against what the provider says happened, and listing each difference.
_Avoid_: recon, settlement matching (in prose)

**Mismatch**:
One difference found by reconciliation: a status, an amount or a fee that differs, or a record that only one side has.
_Avoid_: break, discrepancy

**Payout**:
Money a merchant sends from its provider balance to someone's mobile money wallet or bank account.
_Avoid_: disbursement, transfer, withdrawal (in prose)

**Recipient**:
The person or business a payout goes to.
_Avoid_: beneficiary, payee

**Soft decline**:
A decline that may succeed later without the shopper doing anything (insufficient funds, issuer busy, processing error).
_Avoid_: temporary decline

**Hard decline**:
A decline that will not succeed if retried (stolen card, closed account, wrong number, fraud).
_Avoid_: permanent failure

**Recovery**:
Trying a soft-declined payment again later, when the shopper is not present, by a fixed plan. Only for payments Zepay may charge without the shopper (renewals and saved-card payments the merchant marked off-session).
_Avoid_: dunning, retry (in prose)

**Fraud check**:
The step before routing that scores a payment and decides allow, review or block.
_Avoid_: risk screening

**Fraud provider**:
An outside service that scores a payment for fraud. Zepay also has built-in rules.
_Avoid_: risk engine

**Review**:
A fraud check outcome: the payment is authorized but not captured until the merchant approves it.
_Avoid_: manual review queue (in prose), hold

**Dispute**:
The shopper asks their bank to take a payment back, because they say it was fraud or because something was wrong with what they bought. The seller answers it at the provider. Zepay shows it on the payment and learns from it.
_Avoid_: chargeback (in prose)

**Fraud mark**:
The seller's word that a payment was fraud. They can block that card, phone and email in the same step, and take it all back.
_Avoid_: flag, report

**Card testing**:
Someone trying many stolen cards on a **payment page** to find the ones that work. The seller pays for it in fees and disputes.
_Avoid_: carding, card attack

**Card fingerprint**:
A keyed code that is the same each time the same card is typed at the same seller, and says nothing about the number. It lets Zepay count tries of one card. It differs between sellers, so nobody can follow a card from one to another.
_Avoid_: card hash, card token (that is Zepay's vault token)

**Network token**:
A card stand-in issued by the card network (Visa, Mastercard) through a **tokenization provider**. It keeps working when the shopper's card is reissued and often gets higher approval.
_Avoid_: card token (that is Zepay's vault token)

**Tokenization provider**:
An outside service that issues network tokens and the one-time cryptogram that goes with each use.
_Avoid_: token service provider, TSP (in prose)

## Relationships

- The **Platform operator** creates **Merchants** and gives each one **Secret keys** and **Publishable keys**.
- A **Merchant** has many **Provider accounts**.
- A **Payment** belongs to one **Merchant** and has one or more **Attempts**.
- Each **Attempt** goes to exactly one **Provider account** and carries one **Routing reason**.
- A **Payment** has zero or more **Captures** and **Refunds**, and its **Events** are its full history.
- Every **Event** that moves money adds balanced entries to the **Ledger**.
- A **Seller** is a **Merchant** that signed up on its own. A **Seller** has many **Products**, and each **Product** has one or more **Prices** and one **Payment page**.
- A **Price** has one or more **Currency prices**. The first one the seller sets is its main currency.
- A **Subscription** belongs to one **Subscriber** and one recurring **Price**. Each **Renewal** is a **Payment**.

## Business rules

1. Amounts are whole numbers of the smallest currency unit. Currencies are never mixed in one payment, capture, or refund.
2. A payment moves only forward: needs a method → needs confirmation → processing → (needs a next action) → needs capture → succeeded. It can end as failed or canceled.
3. A payment can be canceled only before anything is captured. Canceling releases a held authorization.
4. Capture can never exceed what was authorized. Several partial captures are allowed until the full amount is taken.
5. A refund needs captured money. Refunds on one payment can never add up to more than was captured.
6. Failover happens only when the outcome is **retryable**. A **decline** is not retried, except a decline the provider itself marks as a processing error.
7. A payment makes at most 3 attempts by default, inside one time budget.
8. The same **idempotency key** with the same request returns the same result. The same key with a different request is refused as `idempotency_conflict`.
9. Every outcome a merchant sees has a listed **error code**. There is no unlisted error. An internal fault shows as `internal_error` with a trace ID.
10. A **secret key** never reaches a browser page. Checkout pages hold only a **publishable key** or a link to one payment.
11. Card numbers live only in the vault. They never appear in logs, reports, or the ledger.
12. Products, provider accounts, payments, payouts and subscriptions belong to **test** or to **live**, never to both. A test never moves real money: live provider keys are refused in test, and a provider with no sandbox, as well as sandbox keys and the **simulator**, are kept to the mode they fit. Webhook endpoints, the routing goal and the fraud rules are shared by both.
13. Zepay never holds funds. Providers move the money, and Zepay records what happened.
14. Anyone can sign up as a **seller** with an email sign-in link. A new seller gets test keys at once. Live keys are turned on by the **platform operator**. Before a signed-in browser sends a live **payout** or changes live provider keys, the seller types a code from their email (ADR 0014).
15. A shopper's **display currency** comes from their country. They can switch it on the **payment page**.
16. Sellers set their own **currency prices**, and those always win. Only when a shopper's currency has no currency price is the main currency price converted at the current **exchange rate** and rounded to a clean amount. A seller can turn conversion off for a price, and then only its set currencies are offered.
17. The amount a shopper sees is the amount they pay. The rate is fixed when the payment starts and stored with it.
18. A card **subscription** renews automatically from the saved card. A mobile money or bank **subscription** gets a **renewal link** each **billing period**.
19. A missed **renewal** starts a **grace period**. If it is not paid by the end of it, the subscription ends.
20. A **subscriber** can cancel at any time. Access continues until the end of the paid **billing period**, and nothing is refunded automatically.
21. Every payment goes through the Zepay **payment page**, and Zepay starts every attempt from its own server, so **failover** can move it to another provider account. Zepay never uses a provider's browser widget. A provider without a server API to start a payment is not added. A provider screen that a server call returns (a 3-D Secure or card page) opens from the Zepay page as a **next action**, and the shopper comes back to the Zepay page for the result.
22. Every attempt, refund and payout records its **provider fee**, reported or estimated, and says which.
23. Routing may weigh cost only when the merchant turns it on, and only among provider accounts likely to approve.
24. **Reconciliation** runs every day for every provider account. A **mismatch** never changes a payment by itself. It is shown until someone resolves it.
25. A **payout** moves to another provider account only when the first one refused it before accepting it. After a provider accepts a payout, Zepay waits for its final status and never sends it twice.
26. **Recovery** retries only **soft declines**, only for payments marked off-session, at most 4 times in 14 days, and stops at the first **hard decline**.
27. A **fraud check** runs before the first attempt. The phone's country is read from its number; a shopper abroad with a number from home adds to the score but is never held for that alone. The simulated fraud provider answers in test only. Block ends the payment as `payment_blocked`. Review authorizes but holds capture until the merchant approves or cancels.
28. A **network token** is used only with a provider that accepts it, and the card number stays in the vault for every other provider.
29. Routing is automatic. Zepay ranks the **eligible accounts** by recent approvals for similar payments from the shopper's country, or the seller's when the shopper's is unknown (and by cost when the merchant chose Balanced) and fails over down that list. Merchants do not write routing rules or fixed splits; turning a provider account on or off is the only manual control. One payment in twenty goes to a provider at random, so Zepay notices when one gets better.
30. **Card testing** is stopped on every seller's live card payments, with no setting. In a rolling hour, a card is refused after 5 tries without a payment, and an internet address after 10, unless it paid as often as it failed: many honest shoppers share one mobile network address. When a seller has 20 declined card payments in the hour and more declined than paid, both limits drop to 2. A new card from a new address always gets its try, so an attacker can never close a seller's page. For live mobile money, an address is refused after 20 payments in the hour that were not paid, when that is more than three times those that were; this stops someone sending prompts to strangers' phones. Other payment methods are never refused by this rule. It is off in test, where developers repeat declined cards on purpose, and for payments without the shopper.

## Example dialogue

> **Dev:** "Stripe returned a timeout on the first **attempt**. Do we fail the **payment**?"
> **Domain expert:** "No. A timeout is a **provider failure**, and it is **retryable**, so **failover** sends a second **attempt** to Adyen. The **routing reason** on that attempt says why."
> **Dev:** "And if Adyen says insufficient funds?"
> **Domain expert:** "That is a **decline**. We stop there. The merchant gets `payment_declined` with the decline reason, and we never try a third provider for the same shopper."

## Flagged ambiguities

- "connector" (code) and **provider** (business) mean the same company. "Connector account" in code is a **provider account**.
- "currency override" (code) and **currency price** (business) are the same thing.
- "void" in provider APIs is what we call **cancel** when it happens before capture.
- "customer" was used for both **merchant** and **shopper**. These are different people, and "customer" is not used.
- "admin" was used for both the **platform operator** and a merchant's own staff. Only the platform operator creates merchants. Merchant staff are out of scope for now.
31. The **fraud check** learns from what the seller's earlier payments turned out to be, matched by card, phone or email, within the same seller and the same mode. One payment marked as fraud, or disputed as fraud, holds the next one; two block it. Any other **dispute**, or a payment the seller refused in **review**, adds to the score and never holds a payment alone. When the seller accepts a held payment, the amount and country signs no longer count for that card or phone, up to that amount. An email alone earns no trust, because anyone can type one. A dispute the seller wins is forgotten. A dispute never changes the payment or its amounts: the provider moves that money. Stripe, Adyen, Checkout.com and Paystack report disputes to Zepay.
