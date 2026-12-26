import { Mail01Icon } from "@hugeicons/core-free-icons"
import type { ZepayFailure } from "@zepay/sdk/effect"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { Input } from "@zepay/kit/ui/input"
import { Label } from "@zepay/kit/ui/label"
import { Spinner } from "@zepay/kit/ui/spinner"
import { useState } from "react"
import type { FormEvent, ReactNode } from "react"
import { run } from "#data/client.ts"
import { emailProblem, normalizeEmail } from "#data/email.ts"
import { keyProblem } from "#data/key.ts"
import { sendSignInLink, signInWithKey } from "#data/session.ts"
import { Failure } from "#parts/failure.tsx"
import { place } from "./place.ts"

const isFailure = (error: unknown): error is ZepayFailure =>
  typeof error === "object" && error !== null && "_tag" in error && (error._tag === "ApiError" || error._tag === "RequestFailed")

/** One form at a time: it remembers what is being sent and what came back. */
const useSending = () => {
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<ZepayFailure>()
  const send = (work: Promise<unknown>, done: () => void) => {
    setSending(true)
    setFailure(undefined)
    void work.then(done, (error: unknown) => setFailure(isFailure(error) ? error : undefined)).finally(() => setSending(false))
  }
  return { sending, failure, send }
}

const Field = ({ id, label, problem, children }: { readonly id: string; readonly label: string; readonly problem: string | undefined; readonly children: ReactNode }) => (
  <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {problem === undefined ? null : (
      <p id={`${id}-problem`} className="text-[13px] text-destructive">
        {problem}
      </p>
    )}
  </div>
)

const EmailForm = ({ sent }: { readonly sent: (email: string) => void }) => {
  const [email, setEmail] = useState("")
  const [checked, setChecked] = useState(false)
  const { sending, failure, send } = useSending()
  const problem = checked ? emailProblem(email) : undefined
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (emailProblem(email) === undefined) {
      send(run(sendSignInLink(place, email)), () => sent(normalizeEmail(email)))
    }
  }
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <Field id="email" label="Email" problem={problem}>
        <Input id="email" type="email" autoComplete="email" autoFocus value={email} onChange={(event) => setEmail(event.target.value)} aria-invalid={problem !== undefined} aria-describedby="email-problem" />
      </Field>
      {failure === undefined ? null : <Failure failure={failure} />}
      <Button type="submit" className="w-full" disabled={sending}>
        {sending ? <Spinner /> : null}
        Email me a sign-in link
      </Button>
    </form>
  )
}

const KeyForm = () => {
  const [key, setKey] = useState("")
  const [checked, setChecked] = useState(false)
  const { sending, failure, send } = useSending()
  const refused = failure?._tag === "ApiError" && failure.type === "Unauthorized"
  const problem = checked ? (keyProblem(key) ?? (refused ? "Zepay does not know this key. Copy it again, or use your email." : undefined)) : undefined
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (keyProblem(key) === undefined) {
      send(run(signInWithKey(place, key)), () => window.location.assign("/"))
    }
  }
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <Field id="key" label="Secret key" problem={problem}>
        <Input id="key" type="password" autoComplete="off" spellCheck={false} autoFocus value={key} onChange={(event) => setKey(event.target.value)} aria-invalid={problem !== undefined} aria-describedby="key-problem" />
      </Field>
      {failure === undefined || refused ? null : <Failure failure={failure} />}
      <Button type="submit" className="w-full" disabled={sending}>
        {sending ? <Spinner /> : null}
        Sign in
      </Button>
    </form>
  )
}

export interface SignInProps {
  /** The visitor came from a sign-in link that no longer works. */
  readonly linkInvalid: boolean
}

export const SignIn = ({ linkInvalid }: SignInProps) => {
  const [way, setWay] = useState<"email" | "key">("email")
  const [sentTo, setSentTo] = useState<string>()
  return (
    <main className="grid min-h-dvh place-items-center overflow-y-auto p-5 md:p-2">
      <title>Sign in · Zepay</title>
      <div className="w-full max-w-[400px] rounded-2xl bg-background p-7 shadow-sheet md:p-9">
        {sentTo === undefined ? (
          <>
            <h1 className="mb-7 font-display text-[28px] leading-[1.15] font-medium tracking-[-0.025em]">
              <span className="block">Sign in to Zepay.</span>
              <span className="block text-faint">{way === "email" ? "New here? Same button." : "With a secret key."}</span>
            </h1>
            {linkInvalid && way === "email" ? (
              <p role="alert" className="mb-5 rounded-xl bg-warning/8 px-4 py-3 text-[13px] text-warning-foreground">
                That sign-in link was used already or is too old. Ask for a new one.
              </p>
            ) : null}
            {way === "email" ? <EmailForm sent={setSentTo} /> : <KeyForm />}
            <Button variant="ghost" className="mt-2 w-full text-muted-foreground" onClick={() => setWay(way === "email" ? "key" : "email")}>
              {way === "email" ? "Use a secret key instead" : "Use my email instead"}
            </Button>
          </>
        ) : (
          <div role="status">
            <span className="mb-5 grid size-10 place-items-center rounded-xl bg-accent text-primary">
              <Icon icon={Mail01Icon} className="size-5" />
            </span>
            <h1 className="font-display text-[28px] leading-[1.15] font-medium tracking-[-0.025em]">Check your inbox.</h1>
            <p className="mt-3 text-pretty break-words text-muted-foreground">
              We sent a link to <span className="font-medium text-foreground">{sentTo}</span>. It works once, for 15 minutes.
            </p>
            <Button variant="outline" className="mt-6 w-full" onClick={() => setSentTo(undefined)}>
              Use a different email
            </Button>
          </div>
        )}
      </div>
    </main>
  )
}

