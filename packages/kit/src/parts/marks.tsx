import { BankIcon, CpuIcon, CreditCardIcon, SmartPhone01Icon, Wallet01Icon } from "@hugeicons/core-free-icons"
import type { PaymentMethod } from "@zepay/domain"
import { cn } from "cn"
import { countryOfCurrency, flagOf } from "./flags.ts"
import { Icon } from "./icon.tsx"
import type { IconShape } from "./icon.tsx"
import { logoOf } from "./logos.ts"

const tile = "grid size-5 shrink-0 place-items-center overflow-hidden rounded-[5px] border bg-background"

interface MarkProps {
  readonly className?: string | undefined
}

const Glyph = ({ icon, className }: MarkProps & { readonly icon: IconShape }) => (
  <span aria-hidden="true" className={cn(tile, "text-muted-foreground", className)}>
    <Icon icon={icon} className="size-3/5" />
  </span>
)

/**
 * The mark of a provider or a mobile money network: its official file, or a
 * lettered tile when there is none. Never an imitation.
 */
export const BrandMark = ({ brand, name, className }: MarkProps & { readonly brand: string; readonly name?: string }) => {
  if (brand === "simulator") {
    return <Glyph icon={CpuIcon} className={className} />
  }
  const logo = logoOf(brand)
  return (
    <span aria-hidden="true" className={cn(tile, "text-[10px] font-semibold text-muted-foreground", className)}>
      {logo === undefined ? (
        (name ?? brand).trim().charAt(0).toUpperCase()
      ) : (
        <img src={logo} alt="" decoding="async" className="size-full object-contain" />
      )}
    </span>
  )
}

export const MethodMark = ({ method, className }: MarkProps & { readonly method: PaymentMethod | undefined }) => {
  switch (method?._tag) {
    case "mobile_money":
      return <BrandMark brand={method.provider} className={className} />
    case "bank_transfer":
      return <Glyph icon={BankIcon} className={className} />
    case "wallet_redirect":
      return logoOf(method.provider) === undefined ? (
        <Glyph icon={Wallet01Icon} className={className} />
      ) : (
        <BrandMark brand={method.provider} className={className} />
      )
    case "card":
      return <Glyph icon={CreditCardIcon} className={className} />
    case undefined:
      return <Glyph icon={SmartPhone01Icon} className={className} />
  }
}

export const CountryFlag = ({ country, className }: MarkProps & { readonly country: string }) => {
  const flag = flagOf(country)
  return flag === undefined ? null : (
    <img src={flag} alt="" decoding="async" className={cn("h-3 w-4 shrink-0 rounded-[2px] shadow-[0_0_0_1px_var(--border)]", className)} />
  )
}

/** A currency's own country flag, or a lettered tile when several countries share it. */
export const CurrencyMark = ({ currency, className }: MarkProps & { readonly currency: string }) => {
  const country = countryOfCurrency(currency)
  return country === undefined ? (
    <span
      aria-hidden="true"
      className={cn("grid h-3 w-4 shrink-0 place-items-center rounded-[2px] bg-accent text-[6px] font-bold text-accent-foreground", className)}
    >
      {currency}
    </span>
  ) : (
    <CountryFlag country={country} className={className} />
  )
}

/** The mark of a way to pay, from its id alone: a network, a card, a bank or a wallet. */
export const PayMark = ({ id, className }: MarkProps & { readonly id: string }) => {
  switch (id) {
    case "card":
      return <Glyph icon={CreditCardIcon} className={className} />
    case "bank_transfer":
      return <Glyph icon={BankIcon} className={className} />
    case "wallet_redirect":
      return <Glyph icon={Wallet01Icon} className={className} />
    case "mobile_money":
      return <Glyph icon={SmartPhone01Icon} className={className} />
    default:
      return <BrandMark brand={id} className={className} />
  }
}
