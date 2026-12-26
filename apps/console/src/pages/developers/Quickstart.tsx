import { Link } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { place } from "#app/place.ts"
import { useRead } from "#data/client.ts"
import { Snippet } from "#parts/snippet.tsx"

const checkoutCall = (productId: string): string => `curl ${place.baseUrl}/v1/checkouts \\
  -H "Authorization: Bearer $ZEPAY_SECRET_KEY" \\
  -H "Idempotency-Key: $(uuidgen)" \\
  -H "Content-Type: application/json" \\
  -d '{
    "productId": "${productId}",
    "user": { "id": "user_123" },
    "returnUrl": "https://your-app.com/thanks"
  }'`

const accessCall = `curl ${place.baseUrl}/v1/access/user_123 \\
  -H "Authorization: Bearer $ZEPAY_SECRET_KEY"`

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
  return (
    <section aria-labelledby="quickstart" className="mt-10 px-5 md:px-8">
      <h2 id="quickstart" className="font-display text-[20px] font-medium tracking-[-0.02em]">
        Sell from your own app
      </h2>
      <ol className="mt-5 space-y-8">
        <Step number={1} title="Give your server the key" text="Never put it in a page or an app a shopper can open.">
          <Snippet label="the key" code={"export ZEPAY_SECRET_KEY=sk_test_…"} />
        </Step>
        <Step
          number={2}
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
          <Snippet label="the checkout call" code={checkoutCall(product?.id ?? "prod_…")} />
        </Step>
        <Step number={3} title="Ask what they can use" text="Use your own ID for the user. You get every product they paid for.">
          <Snippet label="the access call" code={accessCall} />
        </Step>
      </ol>
    </section>
  )
}
