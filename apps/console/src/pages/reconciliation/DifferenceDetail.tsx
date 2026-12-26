import { Cancel01Icon, CheckmarkCircle02Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { ReconciliationMismatch } from "@zepay/domain"
import { Amount } from "@zepay/kit/parts/amount"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@zepay/kit/ui/dialog"
import { toast } from "@zepay/kit/ui/sonner"
import { Spinner } from "@zepay/kit/ui/spinner"
import { Textarea } from "@zepay/kit/ui/textarea"
import { useState } from "react"
import { useWrite } from "#data/client.ts"
import { dayNamed, whenOf } from "#domain/when.ts"
import { CopyIcon } from "#parts/copy.tsx"
import { Fact, Facts } from "#parts/facts.tsx"
import { Failure } from "#parts/failure.tsx"
import { Field, noteOf } from "#parts/field.tsx"
import { ProviderName, useProviders } from "#parts/provider.tsx"
import { Status } from "#parts/status.tsx"
import { adviceOf, amountOf, factOf, kindOf, subjectOf } from "./difference.ts"

interface SettleFormProps {
  readonly difference: ReconciliationMismatch
  readonly close: () => void
  readonly settled: () => void
}

const SettleForm = ({ difference, close, settled }: SettleFormProps) => {
  const [note, setNote] = useState("")
  const [checked, setChecked] = useState(false)
  const settle = useWrite((zepay, words: string) => zepay.reconciliation.resolve(difference.id, { note: words }), ["reconciliation"], () => {
    toast.success("Settled")
    settled()
  })
  const missing = checked && note.trim() === ""
  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => {
        event.preventDefault()
        setChecked(true)
        if (note.trim() !== "" && !settle.isPending) {
          settle.mutate(note.trim())
        }
      }}
    >
      <Field id="settle-note" label="What did you find?" problem={missing ? "Write a few words, for whoever looks at this later." : undefined}>
        <Textarea
          id="settle-note"
          rows={3}
          autoFocus
          maxLength={240}
          value={note}
          aria-invalid={missing}
          aria-describedby={noteOf("settle-note")}
          placeholder="They paid it out a day late. No money is missing."
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      {settle.error === null ? null : <Failure failure={settle.error} />}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={close} disabled={settle.isPending}>
          Not yet
        </Button>
        <Button type="submit" disabled={settle.isPending}>
          {settle.isPending ? <Spinner /> : null}
          Mark as settled
        </Button>
      </DialogFooter>
    </form>
  )
}

export interface DifferenceDetailProps {
  readonly difference: ReconciliationMismatch
  readonly close: () => void
}

export const DifferenceDetail = ({ difference, close }: DifferenceDetailProps) => {
  const provider = useProviders()(difference.connectorAccountId)
  const [settling, setSettling] = useState(false)
  const money = amountOf(difference.zepay) ?? amountOf(difference.provider)
  const open = difference.state === "open"
  return (
    <article aria-label={kindOf(difference)} className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-6 pt-6 pb-8">
        <div className="mb-5 flex h-7 items-center justify-between">
          <Status label={open ? "To look at" : "Settled"} tone={open ? "you" : "quiet"} />
          <Button variant="ghost" size="icon-sm" aria-label="Close" onClick={close}>
            <Icon icon={Cancel01Icon} />
          </Button>
        </div>
        {money === undefined ? null : <Amount money={money} size="xl" />}
        <h2 className="mt-3 text-[15px] font-medium">{kindOf(difference)}</h2>
        <p className="mt-1.5 text-pretty">{factOf(difference, provider.name)}</p>
        {open ? <p className="mt-1.5 text-pretty text-muted-foreground">{adviceOf(difference, provider.name)}</p> : null}
        {open || difference.note === undefined ? null : (
          <figure className="mt-5 rounded-xl bg-muted px-4 py-3.5 text-[13px]">
            <blockquote className="text-pretty break-words">{difference.note}</blockquote>
            {difference.resolvedAt === undefined ? null : <figcaption className="mt-1 text-[12px] text-small">{whenOf(difference.resolvedAt)}</figcaption>}
          </figure>
        )}
        <div className="mt-7">
          <Facts>
            <Fact label="Provider">
              <ProviderName {...provider} />
            </Fact>
            <Fact label="Day">{dayNamed(difference.day)}</Fact>
            {difference.paymentId === undefined ? null : (
              <Fact label={subjectOf(difference)}>
                <Link to="/payments/$id" params={{ id: difference.paymentId }} className="font-medium text-primary underline-offset-4 hover:underline">
                  Open
                </Link>
              </Fact>
            )}
            <Fact label="Their reference">
              <span className="min-w-0 truncate">{difference.reference}</span>
              <CopyIcon text={difference.reference} label="Copy their reference" />
            </Fact>
          </Facts>
        </div>
      </div>
      {open ? (
        <footer className="border-t p-4">
          <Button variant="outline" className="w-full" onClick={() => setSettling(true)}>
            <Icon icon={CheckmarkCircle02Icon} />
            Mark as settled
          </Button>
        </footer>
      ) : null}
      <Dialog open={settling} onOpenChange={setSettling}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Settle this difference</DialogTitle>
            <DialogDescription>It leaves the list. The payment itself does not change.</DialogDescription>
          </DialogHeader>
          <SettleForm
            difference={difference}
            close={() => setSettling(false)}
            settled={() => {
              setSettling(false)
              close()
            }}
          />
        </DialogContent>
      </Dialog>
    </article>
  )
}
