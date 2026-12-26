import { Tick02Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { PaymentCounts } from "@zepay/api-spec"
import type { Product } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import { Button, buttonVariants } from "@zepay/kit/ui/button"
import { cn } from "cn"
import { useState } from "react"
import type { ReactNode } from "react"
import { useMerchant, useRead } from "#data/client.ts"
import { FormSheet } from "#parts/form-sheet.tsx"
import { linkOf } from "#pages/products/product.ts"
import { NameForm } from "#pages/settings/NameForm.tsx"

type StepId = "name" | "product" | "pay" | "provider"

export interface StartStep {
  readonly id: StepId
  readonly title: string
  readonly text: string
  readonly done: boolean
}

export interface Start {
  readonly paid: boolean
  /** The product to pay for. */
  readonly product: Product | undefined
  readonly left: number
  readonly steps: ReadonlyArray<StartStep>
}

/** What a new seller has done and what is left. Without an answer to one of the questions there is no list. */
export const useStart = (counts: PaymentCounts | undefined): Start | "loading" | undefined => {
  const { named, mode } = useMerchant()
  const products = useRead(["products", "first"], (zepay) => zepay.products.list({ limit: 20 }))
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list())
  if (counts === undefined || products.data === undefined || accounts.data === undefined) {
    return products.isPending || accounts.isPending ? "loading" : undefined
  }
  const product = products.data.data.find((entry) => entry.active)
  const paid = counts.succeeded > 0
  const steps: ReadonlyArray<StartStep> = [
    { id: "name", title: "Name your business", text: "Shoppers see it when they pay.", done: named },
    // Someone who takes payments from their own app may never need a product.
    { id: "product", title: "Create a product", text: "A name, a price, and it has its own payment page.", done: product !== undefined || paid },
    ...(mode === "test" ? [{ id: "pay" as const, title: "Pay for it once yourself", text: "It is a test, so no money moves.", done: paid }] : []),
    {
      id: "provider",
      title: "Connect your provider",
      text: mode === "test" ? "Try it with their sandbox keys before you sell for real." : "The money goes straight to your account with them.",
      done: accounts.data.data.some((account) => account.connector !== "simulator" && account.status === "enabled")
    }
  ]
  return { paid, product, left: steps.filter((step) => !step.done).length, steps }
}

const Action = ({ step, start, first, name }: { readonly step: StartStep; readonly start: Start; readonly first: boolean; readonly name: () => void }): ReactNode => {
  const look = cn(buttonVariants({ variant: first ? "default" : "outline" }))
  switch (step.id) {
    case "name":
      return (
        <Button variant={first ? "default" : "outline"} onClick={name}>
          Name it
        </Button>
      )
    case "product":
      return (
        <Link to="/products/new" className={look}>
          Create product
        </Link>
      )
    case "pay":
      return start.product === undefined ? null : (
        <a href={linkOf(start.product.id)} target="_blank" rel="noreferrer" className={look}>
          Open the payment page
        </a>
      )
    case "provider":
      return (
        <Link to="/providers/new" search={{}} className={look}>
          Add provider
        </Link>
      )
  }
}

/** The steps to a first sale. Done ones stay, so the seller sees how far they are. */
export const StartList = ({ start }: { readonly start: Start }) => {
  const [naming, setNaming] = useState(false)
  // Once money came in, only what is left is worth showing.
  const steps = start.paid ? start.steps.filter((step) => !step.done) : start.steps
  const next = steps.find((step) => !step.done)
  return (
    <>
      <ol className="border-b">
        {steps.map((step) => (
          <li key={step.id} className="grid min-h-[76px] grid-cols-[28px_minmax(0,1fr)] items-center gap-x-4 gap-y-3 border-t px-5 py-4 sm:grid-cols-[28px_minmax(0,1fr)_auto] md:px-8">
            <span
              className={cn(
                "tnum flex size-7 items-center justify-center rounded-full text-[13px] font-medium",
                step.done ? "bg-accent text-primary" : step === next ? "bg-primary text-primary-foreground" : "border text-muted-foreground"
              )}
            >
              {step.done ? <Icon icon={Tick02Icon} /> : start.steps.indexOf(step) + 1}
            </span>
            <span>
              <span className={cn("block font-medium", step.done ? "text-muted-foreground" : undefined)}>
                {step.title}
                {step.done ? <span className="sr-only">, done</span> : null}
              </span>
              {step.done ? null : <span className="mt-0.5 block text-[13px] text-pretty text-muted-foreground">{step.text}</span>}
            </span>
            {step.done ? null : (
              <span className="col-start-2 sm:col-start-3">
                <Action step={step} start={start} first={step === next} name={() => setNaming(true)} />
              </span>
            )}
          </li>
        ))}
      </ol>
      <FormSheet open={naming} close={() => setNaming(false)}>
        <NameForm close={() => setNaming(false)} />
      </FormSheet>
    </>
  )
}
