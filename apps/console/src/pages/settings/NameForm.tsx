import { Input } from "@zepay/kit/ui/input"
import { toast } from "@zepay/kit/ui/sonner"
import { useState } from "react"
import { useMerchant, useWrite } from "#data/client.ts"
import { Field } from "#parts/field.tsx"
import { SheetForm } from "#parts/form-sheet.tsx"

export const NameForm = ({ close }: { readonly close: () => void }) => {
  const { name: current, named } = useMerchant()
  // A name taken from an email address is no name to start from.
  const [first] = useState(named ? current : "")
  const [name, setName] = useState(first)
  const [checked, setChecked] = useState(false)
  const missing = checked && name.trim() === ""
  const save = useWrite((zepay) => zepay.merchant.update({ name: name.trim() }), ["merchant"], (merchant) => {
    toast.success(`Shoppers now see ${merchant.name}`)
    close()
  })
  return (
    <SheetForm
      title="Name your business"
      text="Shoppers see it when they pay, and on their receipt."
      save="Save name"
      busy={save.isPending}
      failure={save.error}
      changed={name !== first}
      submit={() => {
        setChecked(true)
        if (name.trim() !== "") {
          save.mutate()
        }
      }}
    >
      <Field id="business-name" label="Name" problem={missing ? "Enter the name shoppers know." : undefined}>
        <Input id="business-name" autoFocus autoComplete="organization" maxLength={60} value={name} aria-invalid={missing} onChange={(event) => setName(event.target.value)} />
      </Field>
    </SheetForm>
  )
}
