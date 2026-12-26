import { Link } from "@tanstack/react-router"
import { useState } from "react"
import type { ReactNode } from "react"
import { place } from "#app/place.ts"
import { useRead } from "#data/client.ts"
import type { CodeLanguage } from "#domain/highlight.ts"
import { Snippet } from "#parts/snippet.tsx"
import { Tabs, TabsList, TabsTrigger } from "@zepay/kit/ui/tabs"

interface Language {
  readonly name: string
  readonly code: CodeLanguage
  readonly startTitle: string
  readonly start: string
  readonly startText: string
  /** How to say what is sold from a file, for a language that can. */
  readonly sell?: string
  readonly checkout: (product: string) => string
  readonly access: (productId: string) => string
  readonly hear?: string
}

const javascript: Language = {
  name: "TypeScript",
  code: "javascript",
  startTitle: "Install it and give it the key",
  start: `npm install ${place.baseUrl}/sdk.tgz

export ZEPAY_SECRET_KEY=sk_test_…`,
  startText: "On your server: Node, Bun, Deno or Cloudflare Workers. Never put the key in a page or an app a shopper can open.",
  sell: `npx zepay init

# change the file, then
npx zepay push`,
  checkout: (productId) => `import { Zepay } from "@zepay/sdk"
import type config from "./zepay.config.mts"

const zepay = new Zepay<typeof config>()

const { url } = await zepay.checkout({
  product: "${productId}",
  user: { id: "user_123" },
  returnTo: "https://your-app.com/thanks"
})`,
  access: (productId) => `const access = await zepay.access("user_123")

if (access.has("${productId}")) {
  // let them in
}`,
  hear: `export const POST = zepay.webhooks({
  "payment.succeeded": async ({ payment, user }) => {
    // ship the order
  }
})`
}

const anyLanguage: Language = {
  name: "Any language",
  code: "shell",
  startTitle: "Give your server the key",
  start: "export ZEPAY_SECRET_KEY=sk_test_…",
  startText: "Never put it in a page or an app a shopper can open.",
  checkout: (productId) => `curl ${place.baseUrl}/v1/checkouts \\
  -H "Authorization: Bearer $ZEPAY_SECRET_KEY" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{
    "productId": "${productId}",
    "user": { "id": "user_123" },
    "returnUrl": "https://your-app.com/thanks"
  }'`,
  access: () => `curl ${place.baseUrl}/v1/access/user_123 \\
  -H "Authorization: Bearer $ZEPAY_SECRET_KEY"`
}

const languages = [javascript, anyLanguage]

const Step = ({ number, title, text, children }: { readonly number: number; readonly title: string; readonly text: ReactNode; readonly children: ReactNode }) => (
  <li className="grid grid-cols-[minmax(0,1fr)] gap-x-10 gap-y-3 lg:grid-cols-[minmax(0,260px)_minmax(0,1fr)]">
    <div className="flex gap-3">
      <span className="tnum flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-[12px] font-medium text-primary">{number}</span>
      <div className="pt-0.5">
        <h3 className="font-medium">{title}</h3>
        <p className="mt-1 text-[13px] text-pretty text-muted-foreground">{text}</p>
      </div>
    </div>
    {children}
  </li>
)

/** From a key to a paid user, with calls that work as they are. */
export const Quickstart = () => {
  const products = useRead(["products", "first"], (zepay) => zepay.products.list({ limit: 20 }))
  const product = products.data?.data.find((entry) => entry.active)
  const priceKey = product?.prices.find((price) => price.active && price.key !== undefined)?.key
  const named = product?.key === undefined ? undefined : `${product.key}${priceKey === undefined ? "" : `.${priceKey}`}`
  const sold = named ?? product?.id ?? "pro.monthly"
  const used = product?.key ?? product?.id ?? "pro"
  const [language, setLanguage] = useState(javascript)
  const first = language.sell === undefined ? 2 : 3
  return (
    <section aria-labelledby="quickstart" className="mt-10 px-5 md:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="quickstart" className="font-display text-[20px] font-medium tracking-[-0.02em]">
          Sell from your own app
        </h2>
        <Tabs value={language.name} onValueChange={(name) => setLanguage(languages.find((each) => each.name === name) ?? javascript)}>
          <TabsList aria-label="Language">
            {languages.map(({ name }) => (
              <TabsTrigger key={name} value={name}>
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </div>
      <ol className="mt-5 space-y-8">
        <Step number={1} title={language.startTitle} text={language.startText}>
          <Snippet label="the setup" language="shell" code={language.start} />
        </Step>
        {language.sell === undefined ? null : (
          <Step number={2} title="Say what you sell, in a file" text="Your products and providers live with your code. Push shows what changes and asks first. Already sell here? Start with npx zepay pull.">
            <Snippet label="the file commands" language="shell" code={language.sell} />
          </Step>
        )}
        <Step
          number={first}
          title="Make a checkout"
          text={
            product === undefined ? (
              products.data === undefined ? (
                "Send your user to the url you get back."
              ) : (
                <>
                  You need something to sell first.{" "}
                  <Link to="/products/new" className="font-medium text-primary underline-offset-4 hover:underline">
                    Create product
                  </Link>
                </>
              )
            ) : (
              `This one sells ${product.name}. Send your user to the url you get back.`
            )
          }
        >
          <Snippet label="the checkout call" language={language.code} code={language.checkout(product === undefined && language.sell === undefined ? "prod_…" : sold)} />
        </Step>
        <Step number={first + 1} title="Ask what they can use" text="Use your own ID for the user. You get every product they paid for.">
          <Snippet label="the access call" language={language.code} code={language.access(used)} />
        </Step>
        {language.hear === undefined ? null : (
          <Step
            number={first + 2}
            title="Hear when someone pays"
            text={
              <>
                For work that happens once, like shipping.{" "}
                <Link to="/developers/webhooks" className="font-medium text-primary underline-offset-4 hover:underline">
                  Add endpoint
                </Link>
                , then put its secret in <code className="font-mono text-[12px]">ZEPAY_WEBHOOK_SECRET</code>.
              </>
            }
          >
            <Snippet label="the webhook handler" language={language.code} code={language.hear} />
          </Step>
        )}
      </ol>
    </section>
  )
}
