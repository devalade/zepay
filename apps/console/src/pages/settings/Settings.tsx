import { PencilEdit02Icon } from "@hugeicons/core-free-icons"
import { Headline } from "@zepay/kit/parts/headline"
import { Button } from "@zepay/kit/ui/button"
import { useState } from "react"
import { useMerchant, useRead } from "#data/client.ts"
import { Fact, Facts } from "#parts/facts.tsx"
import { Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { IconAction } from "#parts/icon-action.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { blockedWords, countryWords, largeWords, triesWords } from "./fraud.ts"
import { BlockForm, FraudForm } from "./FraudForms.tsx"
import { NameForm } from "./NameForm.tsx"

export const Settings = () => {
  const { name } = useMerchant()
  const [open, setOpen] = useState(false)
  // A closing sheet keeps drawing its form.
  const [form, setForm] = useState<"name" | "rules" | "blocked">("name")
  const fraud = useRead(["fraud"], (zepay) => zepay.fraud.get())
  const show = (next: typeof form) => {
    setForm(next)
    setOpen(true)
  }
  const close = () => setOpen(false)
  return (
    <div data-scroll-restoration-id="settings" className="h-full overflow-y-auto overscroll-contain pb-10">
      <Headline lead={`${name}.`} rest="The name shoppers see when they pay.">
        <Button variant="outline" onClick={() => show("name")}>
          Change name
        </Button>
      </Headline>
      <section className="max-w-2xl px-5 pt-4 md:px-8" aria-labelledby="fraud">
        <div className="mb-3 flex min-h-7 items-center justify-between gap-4">
          <h2 id="fraud" className="text-[15px] font-medium">
            Fraud
          </h2>
          {fraud.data === undefined ? null : <IconAction label="Edit the fraud rules" icon={PencilEdit02Icon} press={() => show("rules")} />}
        </div>
        {fraud.data === undefined ? (
          fraud.error === null ? (
            <LoadingRows />
          ) : (
            <Failure failure={fraud.error} again={() => void fraud.refetch()} />
          )
        ) : (
          <Facts>
            <Fact label="Large payments">{largeWords(fraud.data)}</Fact>
            <Fact label="Too many tries by one shopper">{triesWords(fraud.data)}</Fact>
            <Fact label="Card or phone from another country">{countryWords(fraud.data)}</Fact>
            <Fact label="Waits for you">
              From a risk of {fraud.data.reviewAt} of 100
            </Fact>
            <Fact label="Refused">
              From a risk of {fraud.data.blockAt} of 100
            </Fact>
            <Fact label="Can never pay">
              {blockedWords(fraud.data)}
              <IconAction label="Edit who can never pay" icon={PencilEdit02Icon} press={() => show("blocked")} />
            </Fact>
          </Facts>
        )}
      </section>
      <FormSheet open={open} close={close}>
        {form === "name" || fraud.data === undefined ? <NameForm close={close} /> : form === "rules" ? <FraudForm rules={fraud.data} close={close} /> : <BlockForm rules={fraud.data} close={close} />}
      </FormSheet>
    </div>
  )
}
