import { taxonomyResponse } from "@zepay/api-spec"
import type { ErrorTaxonomyEntry, TaxonomyErrorKind } from "@zepay/api-spec"
import type { ApiErrorTag } from "@zepay/sdk/effect"
import { cn } from "cn"
import { useEffect, useState } from "react"
import { apiFailureCopy } from "#domain/failure.ts"
import { CopyIcon } from "#parts/copy.tsx"
import { Empty } from "#parts/failure.tsx"
import { SearchField } from "#parts/search-field.tsx"

const sections = [
  { kind: "payment", title: "Payments" },
  { kind: "connector", title: "Providers" },
  { kind: "selling", title: "Products and checkouts" },
  { kind: "subscription", title: "Subscriptions" },
  { kind: "payout", title: "Payouts" },
  { kind: "webhook", title: "Webhooks" },
  { kind: "reconciliation", title: "Reconciliation" },
  { kind: "email", title: "Email" }
] as const satisfies ReadonlyArray<{ readonly kind: TaxonomyErrorKind; readonly title: string }>

const isApiErrorTag = (tag: string): tag is ApiErrorTag => Object.hasOwn(apiFailureCopy, tag)

interface Explained extends ErrorTaxonomyEntry {
  readonly title: string
  readonly action: string
}

/** The console says "sign in again" for these. A developer reads them for their own code. */
const forCode: ReadonlyMap<string, string> = new Map([
  ["unauthorized", "Send your secret key with the call, as Authorization: Bearer sk_…"],
  ["forbidden", "Use a secret key. A publishable key can only be used on a payment page."],
  ["confirmation_required", "Only a signed-in browser gets this. Use a secret key from your server."],
  ["confirmation_code_invalid", "Type the code from the latest email, or ask for a new one."],
  ["merchant_not_found", "Check that the key belongs to your business."]
])

const everyError: ReadonlyArray<Explained> = taxonomyResponse.errors.flatMap((entry) => (isApiErrorTag(entry.tag) ? [{ ...entry, title: apiFailureCopy[entry.tag].title, action: forCode.get(entry.code) ?? apiFailureCopy[entry.tag].action }] : []))

const Row = ({ error, asked }: { readonly error: Explained; readonly asked: boolean }) => (
  <li
    id={error.code}
    className={cn("grid scroll-mt-6 gap-x-8 gap-y-2 border-t px-5 py-4 md:px-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)_150px]", asked ? "bg-accent" : undefined)}
  >
    <div>
      <h3 className="font-medium text-balance">{error.title}</h3>
      <p className="mt-0.5 text-[13px] text-pretty text-muted-foreground">{error.action}</p>
    </div>
    <p className="flex h-6 min-w-0 items-center gap-1">
      <code className="truncate font-mono text-[12.5px]">{error.code}</code>
      <CopyIcon text={error.code} label={`Copy ${error.code}`} />
      <span className="tnum ml-auto text-[13px] text-small lg:ml-2">{error.httpStatus}</span>
    </p>
    <p className="text-[13px] text-small lg:leading-6">{error.retryable ? "Safe to send again" : "Fix it first"}</p>
  </li>
)

/** Every error code, what happened and what to do. An error's own address opens on its row. */
export const ErrorList = ({ asked }: { readonly asked: string }) => {
  const [words, setWords] = useState<string>()
  useEffect(() => {
    if (asked !== "") {
      document.getElementById(asked)?.scrollIntoView({ block: "center" })
    }
  }, [asked])
  const needle = (words ?? "").toLowerCase()
  const matches = everyError.filter((error) => `${error.code} ${error.title} ${error.httpStatus}`.toLowerCase().includes(needle))
  return (
    <>
      <SearchField label="Find an error" placeholder="Code or words" value={words} change={setWords} className="mx-5 mb-6 sm:max-w-xs md:mx-8" />
      {matches.length === 0 ? <Empty>No error matches.</Empty> : null}
      {sections.map(({ kind, title }) => {
        const rows = matches.filter((error) => error.kind === kind)
        return rows.length === 0 ? null : (
          <section key={kind} className="mb-8">
            <h2 className="px-5 pb-2 text-[13px] text-muted-foreground md:px-8">{title}</h2>
            <ul className="border-b">
              {rows.map((error) => (
                <Row key={error.code} error={error} asked={error.code === asked} />
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}
