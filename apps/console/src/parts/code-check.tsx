import { Button } from "@zepay/kit/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@zepay/kit/ui/dialog"
import { Input } from "@zepay/kit/ui/input"
import { Spinner } from "@zepay/kit/ui/spinner"
import { useCallback, useState } from "react"
import type { ReactNode } from "react"
import { useWrite } from "#data/client.ts"
import { CodeCheck } from "#data/code-check.ts"
import { describeFailure } from "#domain/failure.ts"
import { Failure } from "./failure.tsx"
import { Field, noteOf } from "./field.tsx"

const codeLength = 6

type Answer = (confirmed: boolean) => void

/**
 * Any write below it may turn out to need the code from the seller's email.
 * It is asked for on top of the form that needed it, and the write then goes
 * on by itself, so nothing typed is lost.
 */
export const CodeCheckProvider = ({ children }: { readonly children: ReactNode }) => {
  const [answer, setAnswer] = useState<Answer>()
  const [code, setCode] = useState("")
  const [checked, setChecked] = useState(false)
  const send = useWrite((zepay) => zepay.auth.sendCode(), [])
  const confirm = useWrite((zepay, typed: string) => zepay.auth.confirm(typed), [])
  const { mutate: sendCode } = send
  const { reset } = confirm
  const ask = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        setCode("")
        setChecked(false)
        reset()
        setAnswer(() => resolve)
        sendCode()
      }),
    [reset, sendCode]
  )
  const finish = (confirmed: boolean) => {
    setAnswer(undefined)
    answer?.(confirmed)
  }
  const wrong = confirm.error?._tag === "ApiError" && confirm.error.type === "ConfirmationCodeInvalid" ? confirm.error : null
  const problem = wrong !== null ? `${describeFailure(wrong).title}.` : checked && code.length < codeLength ? "Type all 6 digits." : undefined
  const failure = send.error ?? (wrong === null ? confirm.error : null)
  return (
    <CodeCheck value={ask}>
      {children}
      <Dialog
        open={answer !== undefined}
        onOpenChange={(next) => {
          if (!next && !confirm.isPending) {
            finish(false)
          }
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Check your email</DialogTitle>
            <DialogDescription>
              {send.isPending ? "Sending you a 6-digit code." : "Type the 6-digit code we sent you. We ask before live money or live keys move, in case someone else is using your browser."}
            </DialogDescription>
          </DialogHeader>
          <form
            noValidate
            className="contents"
            onSubmit={(event) => {
              event.preventDefault()
              // Drawn on top of another form, which must not hear this one.
              event.stopPropagation()
              setChecked(true)
              if (code.length === codeLength && !confirm.isPending) {
                confirm.mutate(code, { onSuccess: () => finish(true) })
              }
            }}
          >
            <Field id="email-code" label="Code" problem={problem}>
              <Input
                id="email-code"
                className="tnum tracking-[0.2em]"
                inputMode="numeric"
                autoComplete="one-time-code"
                autoFocus
                value={code}
                aria-invalid={problem !== undefined}
                aria-describedby={noteOf("email-code")}
                onChange={(event) => {
                  setCode(event.target.value.replaceAll(/\D/gu, "").slice(0, codeLength))
                  setChecked(false)
                  reset()
                }}
              />
            </Field>
            {failure === null ? null : <Failure failure={failure} />}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={send.isPending || confirm.isPending}
                onClick={() => {
                  setCode("")
                  setChecked(false)
                  reset()
                  sendCode()
                }}
              >
                {send.isPending ? <Spinner /> : null}
                Send a new code
              </Button>
              <Button type="submit" disabled={confirm.isPending}>
                {confirm.isPending ? <Spinner /> : null}
                Confirm
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </CodeCheck>
  )
}
