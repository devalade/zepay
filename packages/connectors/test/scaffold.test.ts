import { expect, it } from "vitest"
import { adyen, checkout, fedapay, feexpay, flutterwave, kkiapay, pawapay, payplus, paystack, stripe } from "@zepay/connectors"

it("resolves the package entry point through its workspace name", async () => {
  const entry = await import("@zepay/connectors")

  expect(entry).toBeTypeOf("object")
})

it("exposes every provider adapter as its own namespace", () => {
  expect(typeof adyen.makeAdyenConnector).toBe("function")
  expect(typeof checkout.makeCheckoutConnector).toBe("function")
  expect(typeof fedapay.makeFedapayConnector).toBe("function")
  expect(typeof feexpay.makeFeexpayConnector).toBe("function")
  expect(typeof flutterwave.makeFlutterwaveConnector).toBe("function")
  expect(typeof kkiapay.makeKkiapayConnector).toBe("function")
  expect(typeof pawapay.makePawapayConnector).toBe("function")
  expect(typeof payplus.makePayplusConnector).toBe("function")
  expect(typeof paystack.makePaystackConnector).toBe("function")
  expect(typeof stripe.makeStripeConnector).toBe("function")
})

it("keeps provider symbols out of the package root so two adapters cannot collide", async () => {
  const root = await import("@zepay/connectors")

  expect("declineCodeOf" in root).toBe(false)
  expect("makeStripeConnector" in root).toBe(false)
  expect("makeAdyenConnector" in root).toBe(false)
})
