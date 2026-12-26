# Flows

Walked on 26 December 2026 as a new seller and as a shopper, on a fresh local copy: sign up, create a
product, share it, pay by card, mobile money and bank, subscribe, then every console page. Each section
says what happens today, what is wrong, and the flow it must have before its page is redesigned.

Status: **open** (to fix), **fixed**.

## 1. Start

Today: email link, then the Overview with "NGN 0.00", "No decline spike" and four shortcuts.

| # | Wrong | Status |
|---|---|---|
| 1.1 | A new seller is given no first step. | fixed |
| 1.2 | The business name is the part of the email before the `@`. Shoppers see "awa" on the payment page, and no screen can change it. | fixed |
| 1.3 | "Welcome back." greets people who have never been here. | fixed |
| 1.4 | Settings says "Live · host" to a seller who only has test keys. | fixed |
| 1.5 | "Decline spike" shows as soon as one payment is declined. Nothing is compared with a usual level. | fixed |

Must be: sign in → name the business → connect a provider (the simulator is ready in test) → create a
product with its price → open the payment page and pay it once → "You can sell". The Overview is this list
until it is done, then becomes the Overview.

## 2. Sell

Today: name the product, create it, then find the price form lower in the same sheet, then copy the link.

| # | Wrong | Status |
|---|---|---|
| 2.1 | A product can be created without a price, and its link can be copied. The shopper reads "Switch the currency on this page" with no currency to switch. | fixed |
| 2.2 | "Create payment link" on the Overview opens the payments list. No screen creates a link. | fixed |
| 2.3 | The link is one small icon among the sheet's buttons, though it is the reason the product exists. | fixed |
| 2.4 | A new price starts in NGN whatever the seller's country. | fixed |

Must be: name, price and picture in one form → "Create product" → the link, large, with Copy and Open.

## 3. Pay (the shopper)

| # | Wrong | Status |
|---|---|---|
| 3.1 | Opening the page creates a payment. Every visit fills "Needs action" and lowers the approval rate (4 of 10 when 4 of 4 tries were approved). | fixed |
| 3.2 | With no provider for the payment, the shopper fills in a card and is refused after. The payment stays "Processing" for ever. | fixed |
| 3.3 | Methods no provider can take are offered. | fixed |
| 3.4 | "Your receipt goes here", but no receipt is ever sent. | fixed |
| 3.5 | After paying there is no way back to the shop. No API accepts a return address. | fixed |
| 3.8 | A bank with its own page sent the shopper there and never back. | fixed |
| 3.9 | A subscriber's page did not say what the subscription was for or who sold it. | fixed |
| 3.6 | After a declined card, a second card was refused with "This payment has already moved on". | fixed |

Must be: only methods that can work → pay → receipt by email → back to the shop when it gave an address.
A payment exists from the moment the shopper presses Pay, not before.
After a decline the shopper pays again on the same page, as a new payment. When the provider never answered,
the page offers no second try, because the first may have charged.

## 4. Payments and refunds

| # | Wrong | Status |
|---|---|---|
| 4.1 | A payment cannot be refunded from the console. The Refunds page can only stay empty. | fixed |
| 4.2 | A payment shows raw metadata, with Zepay's own fields in it (`subscription_intent`, `rate_as_of`). | fixed |
| 4.3 | The shopper is missing: no email on the list or the payment. | fixed |
| 4.4 | Reasons read like logs: "Only connector account eligible for bank_transfer in XOF from BJ". | fixed |

Must be: find by shopper, order or reference → see who paid, what happened and where the money is →
Refund, Capture or Cancel right there, each asking first.

## 5. Subscriptions

| # | Wrong | Status |
|---|---|---|
| 5.1 | The product is an ID, not its name. | fixed |
| 5.2 | The first payment is not listed: "No renewal has been attempted yet" beside a paid period. | fixed |

Must be: who, which product, how much, paid until when, every payment so far, cancel.

## 6. Providers and routing

| # | Wrong | Status |
|---|---|---|
| 6.1 | Routing says "No accounts can take a payment" while the simulator is taking them. | fixed |
| 6.2 | A provider asks for its webhook secret without showing the address to register there first. | fixed |
| 6.3 | A new account says "Never tested". The keys are not checked when they are saved. | fixed |

Must be: pick the provider → copy our address into its dashboard → paste the keys → we test them at once
→ it is in routing.

## 7. Payouts and reconciliation

| # | Wrong | Status |
|---|---|---|
| 7.1 | The payout form opens with no provider able to pay out, and fails only on Send. | fixed |
| 7.2 | "Every record matches its provider" shows when nothing was ever compared. | fixed |

## 8. Developers

| # | Wrong | Status |
|---|---|---|
| 8.1 | Errors carry a `doc_url` that opens the console, not an explanation. | fixed |
| 8.2 | There is no quickstart. A key is created and the page ends there. | fixed |

## 9. Arrive and sign in

Walked on 26 December 2026 as a developer who was sent the link, and as a seller coming back.

| # | Wrong | Status |
|---|---|---|
| 9.1 | A visitor at `/` gets a sign-in form. Nothing says what Zepay is, who it is for, or why to give an email. | fixed |
| 9.2 | `/demo`, the link in the README, opens the sign-in form. | fixed |
| 9.3 | The sign-in page waits for the network before it draws, and downloads the whole console first. | fixed |
| 9.4 | Asking for too many links says "Too many requests for this merchant" to someone who is not one yet. | fixed |
| 9.5 | After the link is sent, the only thing to do is change the email. It cannot be sent again. | fixed |
| 9.6 | No demo payment was saved by a second provider, which is what Zepay is for. | fixed |

Must be: `/` → what goes wrong today, seen happening, and how it ends → "Start with a test payment" or the
demo → `/login`, one field → "Check your inbox", with the inbox one press away → the console at `/`.

- `/` is the landing page for a visitor and the console for a browser with a session. The Worker decides
  (`apps/api/src/page-shell.ts`), so neither ever flashes the other.
- `/login` is the sign-in page. Someone already signed in goes on to the console. Any console address
  still shows the sign-in when there is no session.
- The landing page is HTML before any script: `apps/console/scripts/prerender.mjs` writes it at build. The code
  it shows is in `apps/console/src/landing/shown`, which the typecheck covers.

## The SDK

Done on 26 December 2026: every line of "Must be" below works, and `apps/api/test/sdk.test.ts` proves it against the real API.
The site serves the package at `/sdk.tgz`. Publishing `packages/sdk/dist/npm` to npm is the owner's step.

Compared with the docs of Polar, Creem and Dodo Payments.

| | Zepay before | Polar | Must be |
|---|---|---|---|
| Works without learning a library | No, every call is an Effect | Yes | Yes. Effect stays at `@zepay/sdk/effect` |
| Start a checkout | 2 calls, no return address | 1 call | 1 call |
| Test or live | Base URL | `environment` flag | Read from the key |
| "Does this user have access?" | Not possible | `getStateExternal`, then search a list | `zepay.access(userId).has(product)` |
| Webhooks | Verify by hand | Next.js adapter, or about 30 lines | One handler for any framework |
| Errors | Typed | `instanceof` classes | `error.code`, with the full list in the editor |
| Repeat safely | By hand | Not in its SDK page | Automatic, same key on every retry |

```ts
import { Zepay } from "@zepay/sdk"

const zepay = new Zepay() // ZEPAY_SECRET_KEY

const { url } = await zepay.checkout({
  product: "prod_…",
  user: { id: "user_123", email: "awa@boutique.example" },
  returnTo: "https://shop.example/thanks"
})

const access = await zepay.access("user_123")
if (access.has("prod_…")) { /* … */ }

export const POST = zepay.webhooks({
  "payment.succeeded": async ({ payment, user }) => { /* … */ },
  "subscription.ended": async ({ user }) => { /* … */ }
})
```

`zepay.webhooks` takes a web `Request` and returns a `Response`, so Next.js, Hono, Remix, SvelteKit, Bun
and Workers need no adapter.

## Order of work

1. Pay (3), then Sell (2): the money path.
2. The SDK, on the checkout, return address and access that step 1 adds.
3. Start (1), Payments and refunds (4), Subscriptions (5).
4. Providers and routing (6), Payouts and reconciliation (7), Developers (8).

Each step fixes its flow, then redesigns its pages, then ships.
