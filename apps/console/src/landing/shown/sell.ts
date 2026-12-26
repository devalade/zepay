import { Zepay } from "@zepay/sdk"
import type config from "./zepay.config.ts"

const zepay = new Zepay<typeof config>()

export const { url } = await zepay.checkout({
  product: "pro.monthly",
  user: { id: "user_123" },
  returnTo: "https://your-app.com/thanks"
})

const access = await zepay.access("user_123")

if (access.has("pro")) {
  // let them in
}
