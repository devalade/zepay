import type { ZepayFailure } from "@zepay/sdk/effect"
import { Button } from "@zepay/kit/ui/button"
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@zepay/kit/ui/sheet"
import { Spinner } from "@zepay/kit/ui/spinner"
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react"
import type { ReactNode } from "react"
import { Confirm } from "./confirm.tsx"
import { Failure } from "./failure.tsx"

const Unsaved = createContext<(unsaved: boolean) => void>(() => undefined)

export interface FormSheetProps {
  readonly open: boolean
  readonly close: () => void
  /** The form. It starts afresh each time the sheet opens. */
  readonly children: ReactNode
}

/** Every create or edit form opens here. Closing it with work inside asks first. */
export const FormSheet = ({ open, close, children }: FormSheetProps) => {
  const unsaved = useRef(false)
  const [asking, setAsking] = useState(false)
  const mark = useCallback((next: boolean) => {
    unsaved.current = next
  }, [])
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (next) {
          return
        }
        if (unsaved.current) {
          setAsking(true)
        } else {
          close()
        }
      }}
    >
      <SheetContent className="w-full! max-w-none! gap-0 sm:w-[460px]!">
        <Unsaved value={mark}>{children}</Unsaved>
        <Confirm
          open={asking}
          close={() => setAsking(false)}
          title="Leave without saving?"
          text="What you typed here will be lost."
          yes="Leave"
          no="Keep editing"
          danger
          busy={false}
          failure={null}
          confirm={() => {
            setAsking(false)
            close()
          }}
        />
      </SheetContent>
    </Sheet>
  )
}

export interface SheetFormProps {
  readonly title: string
  readonly text?: ReactNode
  /** The verb on the button: "Create product". */
  readonly save: string
  readonly busy: boolean
  readonly failure: ZepayFailure | null
  /** True once something was typed that is not saved. */
  readonly changed: boolean
  readonly submit: () => void
  readonly children: ReactNode
  /** A second action beside saving, such as testing keys. */
  readonly aside?: ReactNode
}

export const SheetForm = ({ title, text, save, busy, failure, changed, submit, children, aside }: SheetFormProps) => {
  const id = useId()
  const mark = useContext(Unsaved)
  const problem = useRef<HTMLDivElement>(null)
  useEffect(() => {
    mark(changed)
    return () => mark(false)
  }, [mark, changed])
  useEffect(() => {
    if (failure !== null) {
      problem.current?.scrollIntoView({ block: "nearest" })
    }
  }, [failure])
  return (
    <>
      <SheetTop title={title} text={text} />
      <form
        id={id}
        noValidate
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-6 py-4"
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          if (busy) {
            return
          }
          submit()
          // The first field that needs fixing gets the cursor, after it is marked.
          const form = event.currentTarget
          setTimeout(() => form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus())
        }}
      >
        {children}
        <div ref={problem}>{failure === null ? null : <Failure failure={failure} />}</div>
      </form>
      <SheetFooter className="flex-row border-t p-4">
        {aside}
        <Button type="submit" form={id} className="flex-1" disabled={busy}>
          {busy ? <Spinner /> : null}
          {save}
        </Button>
      </SheetFooter>
    </>
  )
}

export const SheetTop = ({ title, text }: { readonly title: string; readonly text?: ReactNode }) => (
  <SheetHeader className="p-6 pr-14 pb-2">
    <SheetTitle className="font-display text-[22px] leading-tight tracking-[-0.02em] text-balance">{title}</SheetTitle>
    {text === undefined ? null : <SheetDescription>{text}</SheetDescription>}
  </SheetHeader>
)
