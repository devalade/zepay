import type { PayoutCreateRequest } from "@zepay/api-spec"
import type { Wallet } from "@zepay/connectors"
import { formatMoney, makeMoney } from "@zepay/domain"
import type { MobileMoneyProvider, Payout, PayoutId } from "@zepay/domain"
import { BrandMark, CountryFlag } from "@zepay/kit/parts/marks"
import { Input } from "@zepay/kit/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@zepay/kit/ui/select"
import { toast } from "@zepay/kit/ui/sonner"
import { useState } from "react"
import { useRead, useSession, useWrite } from "#data/client.ts"
import { needsCode } from "#data/code-check.ts"
import { countryName } from "#domain/country.ts"
import { currencyOf, numberingOf, phoneOf } from "#domain/wallets.ts"
import { methodName } from "#domain/words.ts"
import { Confirm } from "#parts/confirm.tsx"
import { Field, noteOf } from "#parts/field.tsx"
import { Failure } from "#parts/failure.tsx"
import { SheetForm } from "#parts/form-sheet.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { MoneyField, sameNumber } from "#parts/money-field.tsx"

interface Draft {
  readonly country: string
  readonly network: MobileMoneyProvider | undefined
  readonly phone: string
  readonly name: string
  readonly amount: bigint | undefined
  readonly reason: string
}

const networksIn = (wallets: ReadonlyArray<Wallet>, country: string): ReadonlyArray<MobileMoneyProvider> =>
  wallets.flatMap((wallet) => (wallet.country === country ? [wallet.network] : []))

const countriesIn = (wallets: ReadonlyArray<Wallet>): ReadonlyArray<string> =>
  [...new Set(wallets.map((wallet) => wallet.country))].toSorted((left, right) => countryName(left).localeCompare(countryName(right)))

const draftOf = (wallets: ReadonlyArray<Wallet>, home: string, again: Payout | undefined): Draft => {
  const countries = countriesIn(wallets)
  const wanted = again?.recipient.country ?? home
  const country = countries.includes(wanted) ? wanted : (countries[0] ?? wanted)
  const networks = networksIn(wallets, country)
  const network = again !== undefined && networks.includes(again.recipient.network) ? again.recipient.network : networks.length === 1 ? networks[0] : undefined
  return {
    country,
    network,
    phone: again?.recipient.phoneNumber ?? "",
    name: again?.recipient.name ?? "",
    amount: again?.amount.amount,
    reason: again?.reason ?? ""
  }
}

const requestOf = ({ country, network, phone, name, amount, reason }: Draft): PayoutCreateRequest | undefined => {
  const phoneNumber = phoneOf(country, phone)
  const currency = currencyOf(country)
  if (network === undefined || phoneNumber === undefined || currency === undefined || amount === undefined || amount <= 0n) {
    return undefined
  }
  return {
    amount: makeMoney(amount, currency),
    recipient: { ...(name.trim() === "" ? undefined : { name: name.trim() }), phoneNumber, network, country },
    ...(reason.trim() === "" ? undefined : { reason: reason.trim() })
  }
}

interface Sending {
  readonly request: PayoutCreateRequest
  readonly key: string
}

export interface SendMoneyProps {
  readonly wallets: ReadonlyArray<Wallet>
  /** A payout that failed, to send again. */
  readonly again: Payout | undefined
  readonly sent: (id: PayoutId) => void
}

export const SendMoney = ({ wallets, again, sent }: SendMoneyProps) => {
  const { merchant } = useSession()
  const [first] = useState(() => draftOf(wallets, merchant.country, again))
  const [draft, setDraft] = useState(first)
  const [checked, setChecked] = useState(false)
  // Kept while the outcome is unknown, so trying again can never pay twice.
  const [sending, setSending] = useState<Sending>()
  const [asking, setAsking] = useState(false)
  const send = useWrite((zepay, { request, key }: Sending) => zepay.payouts.create(request, key), ["payouts"])
  const change = (part: Partial<Draft>) => {
    setDraft({ ...draft, ...part })
    setSending(undefined)
    send.reset()
  }
  const countries = countriesIn(wallets)
  const networks = networksIn(wallets, draft.country)
  const currency = currencyOf(draft.country) ?? "XOF"
  const numbers = numberingOf(draft.country)
  const request = requestOf(draft)
  const badPhone = checked && phoneOf(draft.country, draft.phone) === undefined
  const badNetwork = checked && draft.network === undefined
  const badAmount = checked && (draft.amount === undefined || draft.amount <= 0n)
  return (
    <>
      <SheetForm
        title={again === undefined ? "Send money" : "Send it again"}
        text="It leaves your balance at the provider and lands in a mobile money wallet."
        save={request === undefined ? "Send" : `Send ${formatMoney(request.amount)}`}
        busy={false}
        failure={null}
        changed={draft !== first}
        submit={() => {
          setChecked(true)
          if (request !== undefined) {
            setSending((current) => current ?? { request, key: crypto.randomUUID() })
            setAsking(true)
          }
        }}
      >
        <MoneyField
          id="payout-amount"
          label="Amount"
          autoFocus
          currency={currency}
          value={draft.amount}
          change={(amount) => change({ amount })}
          problem={badAmount ? "Enter how much to send." : undefined}
        />
        <Field id="payout-country" label="Country">
          <Select
            value={draft.country}
            onValueChange={(country) => {
              if (country !== null) {
                const next = networksIn(wallets, country)
                change({ country, amount: sameNumber(draft.amount, currency, currencyOf(country) ?? currency), network: next.length === 1 ? next[0] : next.find((network) => network === draft.network) })
              }
            }}
          >
            <SelectTrigger id="payout-country" className="w-full">
              <SelectValue>
                {(country: string) => (
                  <>
                    <CountryFlag country={country} />
                    {countryName(country)}
                  </>
                )}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {countries.map((country) => (
                <SelectItem key={country} value={country}>
                  <CountryFlag country={country} />
                  {countryName(country)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field id="payout-network" label="Network" problem={badNetwork ? "Pick their network." : undefined}>
          <Select value={draft.network ?? null} onValueChange={(network: MobileMoneyProvider | null) => change({ network: network ?? undefined })}>
            <SelectTrigger id="payout-network" aria-invalid={badNetwork} className="w-full">
              <SelectValue placeholder="Pick a network">
                {(network: MobileMoneyProvider | null) =>
                  network === null ? (
                    <span className="text-muted-foreground">Pick a network</span>
                  ) : (
                    <>
                      <BrandMark brand={network} />
                      {methodName(network)}
                    </>
                  )
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              {networks.map((network) => (
                <SelectItem key={network} value={network}>
                  <BrandMark brand={network} />
                  {methodName(network)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field
          id="payout-phone"
          label="Phone number"
          problem={badPhone ? `Enter a number from ${countryName(draft.country)}${numbers === undefined ? "" : `, like ${numbers.example}`}.` : undefined}
        >
          <Input
            id="payout-phone"
            type="tel"
            inputMode="tel"
            autoComplete="off"
            placeholder={numbers?.example}
            value={draft.phone}
            aria-invalid={badPhone}
            aria-describedby={noteOf("payout-phone")}
            onChange={(event) => change({ phone: event.target.value })}
          />
        </Field>
        <Field id="payout-name" label="Their name" optional>
          <Input id="payout-name" autoComplete="off" value={draft.name} onChange={(event) => change({ name: event.target.value })} />
        </Field>
        <Field id="payout-reason" label="What it is for" optional>
          <Input id="payout-reason" maxLength={140} autoComplete="off" value={draft.reason} onChange={(event) => change({ reason: event.target.value })} />
        </Field>
      </SheetForm>
      <Confirm
        open={asking}
        close={() => setAsking(false)}
        title={sending === undefined ? "Send it?" : `Send ${formatMoney(sending.request.amount)}?`}
        text={
          sending === undefined ? null : (
            <>
              To{" "}
              <span className="tnum font-medium whitespace-nowrap text-foreground">{sending.request.recipient.phoneNumber}</span>
              {sending.request.recipient.name === undefined ? "" : `, ${sending.request.recipient.name}`}, on {methodName(sending.request.recipient.network)}. Money sent to a wrong number cannot be
              taken back.
            </>
          )
        }
        yes="Send it"
        no="Go back"
        busy={send.isPending}
        failure={send.error}
        confirm={() => {
          if (sending === undefined) {
            return
          }
          send.mutate(sending, {
            onSuccess: (payout) => {
              setAsking(false)
              toast.success(`${formatMoney(payout.amount)} is on its way`)
              sent(payout.id)
            },
            onError: (failure) => {
              // A clear refusal is final: the next try is a new payout. Asking for a
              // code is no answer about the payout, so an earlier try may still count.
              if (failure._tag === "ApiError" && failure.type !== "InternalError" && !needsCode(failure)) {
                setSending({ request: sending.request, key: crypto.randomUUID() })
              }
            }
          })
        }}
      />
    </>
  )
}

export interface SendAgainProps extends Omit<SendMoneyProps, "again"> {
  readonly id: PayoutId
}

/** The same form, filled in from a payout that failed. */
export const SendAgain = ({ id, ...form }: SendAgainProps) => {
  const failed = useRead(["payouts", "one", id], (zepay) => zepay.payouts.get(id))
  if (failed.data === undefined) {
    return failed.error === null ? <LoadingRows /> : <Failure failure={failed.error} again={() => void failed.refetch()} className="m-6 mt-14" />
  }
  return <SendMoney {...form} again={failed.data} />
}
