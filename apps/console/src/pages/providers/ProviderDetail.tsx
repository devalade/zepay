import { Cancel01Icon, CheckmarkBadge01Icon, PencilEdit02Icon } from "@hugeicons/core-free-icons"
import type { ConnectorAccount, ConnectorAnalytics } from "@zepay/api-spec"
import { credentialFieldsOf, definitionOf } from "@zepay/connectors"
import type { CurrencyCode } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark, CountryFlag, CurrencyMark, PayMark } from "@zepay/kit/parts/marks"
import { Button } from "@zepay/kit/ui/button"
import { Label } from "@zepay/kit/ui/label"
import { toast } from "@zepay/kit/ui/sonner"
import { Switch } from "@zepay/kit/ui/switch"
import { useState } from "react"
import type { ReactNode } from "react"
import { useWrite } from "#data/client.ts"
import { countryName } from "#domain/country.ts"
import { count, methodName } from "#domain/words.ts"
import { Confirm } from "#parts/confirm.tsx"
import { CopyIcon } from "#parts/copy.tsx"
import { Fact, Facts } from "#parts/facts.tsx"
import { Failure } from "#parts/failure.tsx"
import { FormSheet } from "#parts/form-sheet.tsx"
import { IconAction } from "#parts/icon-action.tsx"
import { accountNameOf } from "#parts/provider.tsx"
import { ReplaceKeys } from "./ConnectProvider.tsx"
import { FeesForm } from "./FeesForm.tsx"
import { feeWords, isOn, sendsNews, webhookAddressOf } from "./provider.ts"

const Chips = ({ title, children }: { readonly title: string; readonly children: ReactNode }) => (
  <section className="mt-6">
    <h3 className="mb-2 text-[13px] text-muted-foreground">{title}</h3>
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-[13px]">{children}</ul>
  </section>
)

export interface ProviderDetailProps {
  readonly account: ConnectorAccount
  readonly results: ConnectorAnalytics | undefined
  /** How many other accounts are on. */
  readonly othersOn: number
  readonly currency: CurrencyCode
  readonly close: () => void
}

export const ProviderDetail = ({ account, results, othersOn, currency, close }: ProviderDetailProps) => {
  const [form, setForm] = useState<"keys" | "fees">()
  const [asking, setAsking] = useState(false)
  const [removing, setRemoving] = useState(false)
  const definition = definitionOf(account.connector)
  const name = accountNameOf(account)
  const on = isOn(account)
  const turn = useWrite((zepay, status: ConnectorAccount["status"]) => zepay.connectorAccounts.update(account.id, { status }), ["connectors"], (changed) => {
    setAsking(false)
    toast.success(isOn(changed) ? `${name} takes payments again` : `${name} is off`)
  })
  const remove = useWrite((zepay) => zepay.connectorAccounts.remove(account.id), ["connectors"], () => {
    toast.success(`${name} is removed`)
    close()
  })
  const unused = results === undefined || results.payments === 0
  const check = useWrite((zepay) => zepay.connectorAccounts.test(account.id), [], (result) => {
    if (!result.checked) {
      toast.message(`${name} has no way to check keys. A first payment will tell.`)
    } else if (result.ok) {
      toast.success("The keys work")
    } else {
      toast.error(`${name} refused the keys. Replace them.`)
    }
  })
  const hasKeys = definition !== undefined && credentialFieldsOf(definition).length > 0
  return (
    <article aria-label={name} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <BrandMark brand={definition?.logo ?? account.connector} name={name} className="size-8 rounded-lg" />
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        <h2 className="font-display text-[26px] leading-tight font-medium tracking-[-0.025em] break-words">{name}</h2>
        <p className="mt-1.5 text-pretty text-muted-foreground">
          {unused
            ? "No payments in the last 30 days."
            : `Approved ${Math.round(results.authorizationRate * 100)}% of ${count(results.payments, "payment")} in the last 30 days.`}
        </p>
        <div className="mt-6 flex items-center justify-between gap-4 rounded-xl border px-4 py-3">
          <Label htmlFor="takes-payments">Takes payments</Label>
          <Switch
            id="takes-payments"
            checked={on}
            disabled={turn.isPending}
            onCheckedChange={(next) => {
              if (next) {
                turn.mutate("enabled")
              } else {
                setAsking(true)
              }
            }}
          />
        </div>
        {turn.error === null || asking ? null : <Failure failure={turn.error} className="mt-3" />}
        {definition === undefined ? null : (
          <>
            <Chips title="Shoppers pay with">
              {definition.capabilities.methods.map((method) => (
                <li key={method} className="flex items-center gap-2">
                  <PayMark id={method} />
                  {methodName(method)}
                </li>
              ))}
            </Chips>
            <Chips title="In">
              {definition.capabilities.currencies.map((code) => (
                <li key={code} className="flex items-center gap-1.5">
                  <CurrencyMark currency={code} />
                  {code}
                </li>
              ))}
            </Chips>
            <Chips title="From">
              {definition.capabilities.countries.map((country) => (
                <li key={country} className="flex items-center gap-1.5">
                  <CountryFlag country={country} />
                  {countryName(country)}
                </li>
              ))}
            </Chips>
          </>
        )}
        <div className="mt-7">
          <Facts>
            <Fact label="Their fee">
              <span className="text-pretty">{feeWords(account.feeSchedule)}</span>
              <IconAction label="Change the fee" icon={PencilEdit02Icon} press={() => setForm("fees")} />
            </Fact>
            {hasKeys ? (
              <Fact label="Keys">
                {account.sandbox === undefined ? null : <span>{account.sandbox ? "Sandbox" : "Live"}</span>}
                <IconAction label="Check the keys" icon={CheckmarkBadge01Icon} busy={check.isPending} press={() => check.mutate()} />
                <IconAction label="Replace the keys" icon={PencilEdit02Icon} press={() => setForm("keys")} />
              </Fact>
            ) : null}
            {definition === undefined || !hasKeys || !sendsNews(definition) ? null : (
              <Fact label="Webhook address">
                <span className="min-w-0 truncate">{webhookAddressOf(account.connector, account.id)}</span>
                <CopyIcon text={webhookAddressOf(account.connector, account.id)} label="Copy the webhook address" />
              </Fact>
            )}
          </Facts>
          {check.error === null ? null : <Failure failure={check.error} className="mt-3" />}
        </div>
        {unused ? (
          <Button variant="ghost" className="mt-5 -ml-2.5 text-destructive hover:text-destructive" onClick={() => setRemoving(true)}>
            Remove {name}
          </Button>
        ) : null}
      </div>
      <Confirm
        open={asking}
        close={() => {
          setAsking(false)
          turn.reset()
        }}
        title={`Turn off ${name}?`}
        text={othersOn === 0 ? "It is your only provider. Nobody can pay you until one is on." : "New payments go to your other providers. Payments it already has can still be refunded."}
        yes="Turn it off"
        no="Keep it on"
        danger={othersOn === 0}
        busy={turn.isPending}
        failure={turn.error}
        confirm={() => turn.mutate("disabled")}
      />
      <Confirm
        open={removing}
        close={() => {
          setRemoving(false)
          remove.reset()
        }}
        title={`Remove ${name}?`}
        text="Its keys are deleted. To use it again, connect it again."
        yes="Remove it"
        no="Keep it"
        danger
        busy={remove.isPending}
        failure={remove.error}
        confirm={() => remove.mutate()}
      />
      <FormSheet open={form !== undefined} close={() => setForm(undefined)}>
        {form === "keys" && definition !== undefined ? (
          <ReplaceKeys account={account} definition={definition} close={() => setForm(undefined)} />
        ) : (
          <FeesForm account={account} name={name} currency={currency} close={() => setForm(undefined)} />
        )}
      </FormSheet>
    </article>
  )
}
