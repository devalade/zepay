import { Add01Icon, Delete02Icon } from "@hugeicons/core-free-icons"
import { definitions } from "@zepay/connectors"
import { currencyCodes } from "@zepay/domain"
import type { CurrencyCode, FraudRules } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import { CountryFlag } from "@zepay/kit/parts/marks"
import { Button } from "@zepay/kit/ui/button"
import { Checkbox } from "@zepay/kit/ui/checkbox"
import { InputGroup, InputGroupAddon, InputGroupInput } from "@zepay/kit/ui/input-group"
import { Label } from "@zepay/kit/ui/label"
import { toast } from "@zepay/kit/ui/sonner"
import { Switch } from "@zepay/kit/ui/switch"
import { Textarea } from "@zepay/kit/ui/textarea"
import { useState } from "react"
import type { ReactNode } from "react"
import { useMerchant, useWrite } from "#data/client.ts"
import { countryName } from "#domain/country.ts"
import { currencyOf } from "#domain/wallets.ts"
import { CurrencySelect } from "#parts/currency-select.tsx"
import { Field, noteOf } from "#parts/field.tsx"
import { SheetForm } from "#parts/form-sheet.tsx"
import { IconAction } from "#parts/icon-action.tsx"
import { MoneyInput, sameNumber } from "#parts/money-field.tsx"
import { blocked, linesOf } from "./fraud.ts"

const useSave = (close: () => void) =>
  useWrite((zepay, rules: FraudRules) => zepay.fraud.put(rules), ["fraud"], () => {
    toast.success("Saved. It counts from the next payment.")
    close()
  })

interface CheckProps {
  readonly id: string
  readonly title: string
  readonly on: boolean
  readonly change: (on: boolean) => void
  readonly children?: ReactNode
}

const Check = ({ id, title, on, change, children }: CheckProps) => (
  <section className="border-b pb-5 last:border-0">
    <div className="flex min-h-9 items-center justify-between gap-4">
      <Label htmlFor={id}>{title}</Label>
      <Switch id={id} checked={on} onCheckedChange={change} />
    </div>
    {on && children !== undefined ? <div className="mt-2.5">{children}</div> : null}
  </section>
)

interface WholeProps {
  readonly id: string
  readonly label: string
  readonly unit: string
  readonly value: string
  readonly problem?: string | undefined
  readonly change: (value: string) => void
}

const Whole = ({ id, label, unit, value, problem, change }: WholeProps) => (
  <Field id={id} label={label} problem={problem}>
    <InputGroup>
      <InputGroupInput id={id} inputMode="numeric" autoComplete="off" value={value} aria-invalid={problem !== undefined} aria-describedby={noteOf(id)} onChange={(event) => change(event.target.value)} />
      <InputGroupAddon align="inline-end">{unit}</InputGroupAddon>
    </InputGroup>
  </Field>
)

const wholeOf = (typed: string, least: number, most: number): number | undefined => {
  const value = /^\d{1,6}$/u.test(typed.trim()) ? Number(typed) : undefined
  return value === undefined || value < least || value > most ? undefined : value
}

interface Limit {
  readonly id: number
  readonly currency: CurrencyCode
  readonly amount: bigint | undefined
}

export interface FraudFormProps {
  readonly rules: FraudRules
  readonly close: () => void
}

export const FraudForm = ({ rules, close }: FraudFormProps) => {
  const { country } = useMerchant()
  const [first] = useState(() => ({
    large: rules.amount.enabled,
    limits: rules.amount.thresholds.map((entry, id): Limit => ({ id, ...entry })),
    tries: rules.velocity.enabled,
    hour: String(rules.velocity.hourlyLimit),
    day: String(rules.velocity.dailyLimit),
    abroad: rules.country.enabled,
    hold: String(rules.reviewAt),
    refuse: String(rules.blockAt)
  }))
  const [draft, setDraft] = useState(first)
  const [checked, setChecked] = useState(false)
  const save = useSave(close)
  const edit = (part: Partial<typeof draft>) => setDraft({ ...draft, ...part })
  const taken = new Set(draft.limits.map((limit) => limit.currency))
  const free = [currencyOf(country) ?? "NGN", ...currencyCodes].find((currency) => !taken.has(currency))
  const hour = wholeOf(draft.hour, 1, 999_999)
  const day = wholeOf(draft.day, 1, 999_999)
  const hold = wholeOf(draft.hold, 0, 100)
  const refuse = wholeOf(draft.refuse, 0, 100)
  const above = "Enter a whole number above 0."
  const upTo100 = "Enter a number from 0 to 100."
  const submit = () => {
    setChecked(true)
    const thresholds = draft.limits.flatMap(({ currency, amount }) => (amount === undefined ? [] : [{ currency, amount }]))
    if (hour === undefined || day === undefined || hold === undefined || refuse === undefined || refuse < hold || (draft.large && thresholds.length < draft.limits.length)) {
      return
    }
    save.mutate({
      ...rules,
      reviewAt: hold,
      blockAt: refuse,
      amount: { enabled: draft.large, thresholds },
      velocity: { enabled: draft.tries, hourlyLimit: hour, dailyLimit: day },
      country: { enabled: draft.abroad }
    })
  }
  return (
    <SheetForm title="What looks like fraud?" save="Save rules" busy={save.isPending} failure={save.error} changed={draft !== first} submit={submit}>
      <Check id="large" title="Large payments" on={draft.large} change={(large) => edit({ large })}>
        <ul className="space-y-2">
          {draft.limits.map((limit) => {
            const put = (part: Partial<Limit>) => edit({ limits: draft.limits.map((entry) => (entry.id === limit.id ? { ...entry, ...part } : entry)) })
            const missing = checked && limit.amount === undefined
            return (
              <li key={limit.id}>
                <div className="flex items-center gap-2">
                  <CurrencySelect value={limit.currency} taken={taken} change={(currency) => put({ currency, amount: sameNumber(limit.amount, limit.currency, currency) })} />
                  <MoneyInput id={`limit-${limit.id}`} label={`Above, in ${limit.currency}`} currency={limit.currency} value={limit.amount} invalid={missing} change={(amount) => put({ amount })} />
                  <IconAction label={`Remove the ${limit.currency} limit`} icon={Delete02Icon} press={() => edit({ limits: draft.limits.filter((entry) => entry.id !== limit.id) })} />
                </div>
                {missing ? (
                  <p id={noteOf(`limit-${limit.id}`)} className="mt-1.5 text-[13px] text-destructive">
                    Enter an amount, or remove this limit.
                  </p>
                ) : null}
              </li>
            )
          })}
        </ul>
        {free === undefined ? null : (
          <Button
            variant="outline"
            size="sm"
            className={draft.limits.length === 0 ? undefined : "mt-2.5"}
            onClick={() => edit({ limits: [...draft.limits, { id: Math.max(-1, ...draft.limits.map((limit) => limit.id)) + 1, currency: free, amount: undefined }] })}
          >
            <Icon icon={Add01Icon} />
            {draft.limits.length === 0 ? "Set a limit" : "Another currency"}
          </Button>
        )}
      </Check>
      <Check id="tries" title="Too many tries by one shopper" on={draft.tries} change={(tries) => edit({ tries })}>
        <div className="grid grid-cols-2 gap-3">
          <Whole id="tries-hour" label="More than" unit="an hour" value={draft.hour} problem={checked && hour === undefined ? above : undefined} change={(typed) => edit({ hour: typed })} />
          <Whole id="tries-day" label="Or more than" unit="a day" value={draft.day} problem={checked && day === undefined ? above : undefined} change={(typed) => edit({ day: typed })} />
        </div>
      </Check>
      <Check id="abroad" title="Card or phone from another country" on={draft.abroad} change={(abroad) => edit({ abroad })} />
      <section>
        <p className="mb-3 text-[13px] text-pretty text-muted-foreground">Each sign adds to the risk of a payment, from 0 to 100. A large amount or another country adds 60.</p>
        <div className="grid grid-cols-2 gap-3">
          <Whole id="hold" label="Wait for me from" unit="of 100" value={draft.hold} problem={checked && hold === undefined ? upTo100 : undefined} change={(typed) => edit({ hold: typed })} />
          <Whole
            id="refuse"
            label="Refuse from"
            unit="of 100"
            value={draft.refuse}
            problem={checked && refuse === undefined ? upTo100 : checked && hold !== undefined && refuse !== undefined && refuse < hold ? "This must not be lower than the first one." : undefined}
            change={(typed) => edit({ refuse: typed })}
          />
        </div>
      </section>
    </SheetForm>
  )
}

const everyCountry = [...new Set(definitions.flatMap((definition) => [...definition.capabilities.countries]))].toSorted((left, right) => countryName(left).localeCompare(countryName(right)))

export const BlockForm = ({ rules, close }: FraudFormProps) => {
  const { blocklist } = rules
  const [first] = useState(() => ({
    phones: blocklist.phones.join("\n"),
    emails: blocklist.emails.join("\n"),
    ips: blocklist.ips.join("\n"),
    cardTokens: blocklist.cardTokens.join("\n"),
    countries: blocklist.countries
  }))
  const [draft, setDraft] = useState(first)
  const save = useSave(close)
  // A country blocked from code may be one no provider here covers.
  const countries = [...new Set([...everyCountry, ...first.countries])]
  return (
    <SheetForm
      title="Who can never pay?"
      text="One on each line."
      save="Save list"
      busy={save.isPending}
      failure={save.error}
      changed={draft !== first}
      submit={() =>
        save.mutate({
          ...rules,
          blocklist: {
            enabled: true,
            phones: linesOf(draft.phones),
            emails: linesOf(draft.emails),
            ips: linesOf(draft.ips),
            cardTokens: linesOf(draft.cardTokens),
            countries: draft.countries
          }
        })
      }
    >
      {blocked.map((kind) => (
        <Field key={kind.list} id={`blocked-${kind.list}`} label={kind.label}>
          <Textarea id={`blocked-${kind.list}`} rows={2} spellCheck={false} value={draft[kind.list]} onChange={(event) => setDraft({ ...draft, [kind.list]: event.target.value })} />
        </Field>
      ))}
      <fieldset>
        <legend className="mb-2 text-sm font-medium">Countries</legend>
        <ul className="grid grid-cols-2 gap-x-4">
          {countries.map((country) => (
            <li key={country}>
              <Label className="min-h-9 font-normal">
                <Checkbox
                  checked={draft.countries.includes(country)}
                  onCheckedChange={(on) => setDraft({ ...draft, countries: on ? [...draft.countries, country] : draft.countries.filter((entry) => entry !== country) })}
                />
                <CountryFlag country={country} />
                <span className="truncate">{countryName(country)}</span>
              </Label>
            </li>
          ))}
        </ul>
      </fieldset>
    </SheetForm>
  )
}
