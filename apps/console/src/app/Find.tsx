import { Add01Icon, CodeIcon, MoneySendSquareIcon, PackageIcon, PlugSocketIcon } from "@hugeicons/core-free-icons"
import { useNavigate } from "@tanstack/react-router"
import { definitionOf } from "@zepay/connectors"
import { Amount } from "@zepay/kit/parts/amount"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark, MethodMark } from "@zepay/kit/parts/marks"
import { Command, CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@zepay/kit/ui/command"
import { useDeferredValue, useState } from "react"
import { useRead } from "#data/client.ts"
import { subtitleOf, titleOf } from "#domain/payment.ts"
import { accountNameOf } from "#parts/provider.tsx"
import { places } from "./places.ts"

const plain = (text: string): string => text.normalize("NFD").replaceAll(/\p{M}/gu, "").toLowerCase()

const everyPlace = [
  ...places,
  { to: "/payouts/reconciliation", label: "Reconciliation", icon: MoneySendSquareIcon },
  { to: "/providers/routing", label: "Routing", icon: PlugSocketIcon },
  { to: "/developers/webhooks", label: "Webhooks", icon: CodeIcon },
  { to: "/developers/errors", label: "Errors", icon: CodeIcon }
] as const

/** Finds a page, a payment, a product or a provider from anywhere. */
export const Find = ({ open, setOpen }: { readonly open: boolean; readonly setOpen: (open: boolean) => void }) => {
  const navigate = useNavigate()
  const [typed, setTyped] = useState("")
  const words = useDeferredValue(typed.trim())
  const payments = useRead(["payments", "find", words], (zepay) => zepay.payments.list(words === "" ? { limit: 6 } : { q: words, limit: 8 }), { enabled: open })
  const products = useRead(["products", "all"], (zepay) => zepay.products.list({ limit: 100 }), { enabled: open })
  const accounts = useRead(["connectors"], (zepay) => zepay.connectorAccounts.list(), { enabled: open })
  const matches = (text: string) => words !== "" && plain(text).includes(plain(words))

  const foundPlaces = everyPlace.filter((entry) => words === "" || matches(entry.label))
  const foundProducts = (products.data?.data ?? []).filter((product) => matches(product.name)).slice(0, 5)

  const pick = (go: Promise<void>) => {
    setOpen(false)
    setTyped("")
    void go
  }

  return (
    <CommandDialog open={open} onOpenChange={setOpen} title="Find" description="Find a page, a payment, a product or a provider">
      <Command label="Find" shouldFilter={false}>
        <CommandInput placeholder="A shopper, an order, a product…" value={typed} onValueChange={setTyped} />
        <CommandList>
          <CommandEmpty>{payments.isFetching ? "Looking…" : "Nothing matches."}</CommandEmpty>
          {payments.data === undefined || payments.data.data.length === 0 ? null : (
            <CommandGroup heading={words === "" ? "Latest payments" : "Payments"}>
              {payments.data.data.map((payment) => (
                <CommandItem key={payment.id} value={payment.id} onSelect={() => pick(navigate({ to: "/payments/$id", params: { id: payment.id } }))}>
                  <MethodMark method={payment.paymentMethod} />
                  <span className="truncate">{titleOf(payment)}</span>
                  <span className="truncate text-muted-foreground">{subtitleOf(payment)}</span>
                  <Amount money={payment.amount} className="ml-auto" />
                </CommandItem>
              ))}
            </CommandGroup>
          )}
          {foundProducts.length > 0 ? (
            <CommandGroup heading="Products">
              {foundProducts.map((product) => (
                  <CommandItem key={product.id} value={product.id} onSelect={() => pick(navigate({ to: "/products/$id", params: { id: product.id } }))}>
                    <Icon icon={PackageIcon} />
                    <span className="truncate">{product.name}</span>
                  </CommandItem>
                ))}
            </CommandGroup>
          ) : null}
          {(accounts.data?.data ?? [])
            .flatMap((account) => {
              const definition = definitionOf(account.connector)
              const name = accountNameOf(account)
              return matches(`${name} ${definition?.label ?? account.connector}`) ? [{ id: account.id, name, brand: definition?.logo ?? account.connector }] : []
            })
            .slice(0, 5)
            .map(({ id, name, brand }) => (
              <CommandItem key={id} value={id} onSelect={() => pick(navigate({ to: "/providers" }))}>
                <BrandMark brand={brand} name={name} />
                {name}
              </CommandItem>
            ))}
          <CommandGroup heading="Go to">
            {words === "" || matches("New product create") ? (
              <CommandItem value="new-product" onSelect={() => pick(navigate({ to: "/products/new" }))}>
                <Icon icon={Add01Icon} />
                New product
              </CommandItem>
            ) : null}
            {foundPlaces.map((entry) => (
              <CommandItem key={entry.to} value={entry.to} onSelect={() => pick(navigate({ to: entry.to }))}>
                <Icon icon={entry.icon} />
                {entry.label}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  )
}
