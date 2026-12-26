import { Cancel01Icon, Refresh01Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { Payout, PayoutId } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark, CountryFlag } from "@zepay/kit/parts/marks"
import { Button, buttonVariants } from "@zepay/kit/ui/button"
import { cn } from "cn"
import { useRead } from "#data/client.ts"
import { countryName } from "#domain/country.ts"
import { methodName, shortId } from "#domain/words.ts"
import { CopyIcon } from "#parts/copy.tsx"
import { Fact, Facts } from "#parts/facts.tsx"
import { Failure } from "#parts/failure.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { ProviderName, useProviders } from "#parts/provider.tsx"
import { Status } from "#parts/status.tsx"
import { Story } from "#parts/story.tsx"
import { WhyProvider } from "#parts/why-provider.tsx"
import { isMoving, recipientOf, stateOf, storyOf } from "./payout.ts"

const Record = ({ payout, close }: { readonly payout: Payout; readonly close: () => void }) => {
  const providerOf = useProviders()
  const { label, tone } = stateOf(payout)
  const { recipient } = payout
  const attempt = payout.attempts.at(-1)
  return (
    <article aria-label={`Payout to ${recipientOf(payout)}`} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <Status label={label} tone={tone} />
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        <Amount money={payout.amount} size="xl" struck={payout.state === "failed"} />
        <h2 className="mt-3 text-[15px] font-medium break-words">{recipientOf(payout)}</h2>
        {recipient.name === undefined ? null : <p className="tnum mt-0.5 text-[13px] text-muted-foreground">{recipient.phoneNumber}</p>}
        {payout.reason === undefined ? null : <p className="mt-0.5 text-[13px] text-pretty break-words text-muted-foreground">{payout.reason}</p>}
        <Story steps={storyOf(payout, (id) => providerOf(id).name)} />
        <div className="mt-7">
          <Facts>
            <Fact label="Network">
              <BrandMark brand={recipient.network} />
              {methodName(recipient.network)}
            </Fact>
            <Fact label="Country">
              <CountryFlag country={recipient.country} />
              {countryName(recipient.country)}
            </Fact>
            {attempt === undefined ? null : (
              <Fact label="Provider">
                <ProviderName {...providerOf(attempt.connectorAccountId)} />
              </Fact>
            )}
            {payout.fee?.amount === undefined ? null : (
              <Fact label={payout.fee.source === "estimated" ? "Fee, estimated" : "Fee"}>
                <Amount money={payout.fee.amount} />
              </Fact>
            )}
            <Fact label="Reference">
              <span className="tnum">{shortId(payout.id)}</span>
              <CopyIcon text={payout.id} label="Copy reference" />
            </Fact>
          </Facts>
          {attempt === undefined ? null : <WhyProvider attempt={attempt} providerOf={providerOf} />}
        </div>
      </div>
      {payout.state === "failed" ? (
        <footer className="border-t p-4">
          <Link to="/payouts/new" search={(current) => ({ ...current, again: payout.id })} className={cn(buttonVariants({ variant: "outline" }), "w-full")}>
            <Icon icon={Refresh01Icon} />
            Send it again
          </Link>
        </footer>
      ) : null}
    </article>
  )
}

export const PayoutDetail = ({ id, close }: { readonly id: PayoutId; readonly close: () => void }) => {
  const payout = useRead(["payouts", "one", id], (zepay) => zepay.payouts.get(id), { every: (found) => (isMoving(found) ? 5000 : undefined) })
  if (payout.data !== undefined) {
    return <Record payout={payout.data} close={close} />
  }
  return (
    <div className="p-6">
      <div className="mb-5 flex justify-end">
        <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
          <Icon icon={Cancel01Icon} />
        </Button>
      </div>
      {payout.error === null ? <LoadingRows /> : <Failure failure={payout.error} again={() => void payout.refetch()} />}
    </div>
  )
}
