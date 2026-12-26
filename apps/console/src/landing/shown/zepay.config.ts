import { defineConfig, env } from "@zepay/sdk"

export default defineConfig({
  providers: {
    fedapay: {
      secretKey: env("FEDAPAY_SECRET_KEY"),
      webhookSecret: env("FEDAPAY_WEBHOOK_SECRET")
    },
    paystack: { secretKey: env("PAYSTACK_SECRET_KEY") }
  },
  products: {
    pro: {
      name: "Pro",
      prices: {
        monthly: { every: "month", amounts: { XOF: 5000, EUR: 800 } }
      }
    }
  }
})
