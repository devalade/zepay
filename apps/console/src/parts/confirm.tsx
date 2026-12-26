import type { ZepayFailure } from "@zepay/sdk/effect"
import { Button } from "@zepay/kit/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@zepay/kit/ui/dialog"
import { Spinner } from "@zepay/kit/ui/spinner"
import type { ReactNode } from "react"
import { Failure } from "./failure.tsx"

export interface ConfirmProps {
  readonly open: boolean
  readonly close: () => void
  readonly title: string
  readonly text: ReactNode
  /** A choice that goes with the answer. */
  readonly children?: ReactNode
  /** What happens, as a verb: "Cancel the payment". */
  readonly yes: string
  readonly no: string
  readonly danger?: boolean
  readonly busy: boolean
  readonly failure: ZepayFailure | null
  readonly confirm: () => void
}

/** Asks once before something that cannot be undone, and stays open if it fails. */
export const Confirm = ({ open, close, title, text, children, yes, no, danger = false, busy, failure, confirm }: ConfirmProps) => (
  <Dialog
    open={open}
    onOpenChange={(next) => {
      if (!next && !busy) {
        close()
      }
    }}
  >
    <DialogContent className="sm:max-w-sm">
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{text}</DialogDescription>
      </DialogHeader>
      {children}
      {failure === null ? null : <Failure failure={failure} />}
      <DialogFooter>
        <Button variant="outline" onClick={close} disabled={busy}>
          {no}
        </Button>
        <Button variant={danger ? "destructive" : "default"} onClick={confirm} disabled={busy}>
          {busy ? <Spinner /> : null}
          {yes}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
)
