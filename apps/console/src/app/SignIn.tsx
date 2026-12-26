import type { ZepayFailure } from "@zepay/sdk/effect"
import { Button, buttonVariants } from "@zepay/kit/ui/button"
import { Input } from "@zepay/kit/ui/input"
import { Label } from "@zepay/kit/ui/label"
import { Spinner } from "@zepay/kit/ui/spinner"
import { useEffect, useState } from "react"
import type { FormEvent, ReactNode } from "react"
import { run } from "#data/client.ts"
import { emailProblem, normalizeEmail } from "#data/email.ts"
import { inboxOf } from "#data/inbox.ts"
import { keyProblem } from "#data/key.ts"
import { sendSignInLink, signInWithKey } from "#data/session.ts"
import { Failure } from "#parts/failure.tsx"
import { Mark } from "#parts/mark.tsx"
import { place } from "./place.ts"

const isFailure = (error: unknown): error is ZepayFailure =>
  typeof error === "object" && error !== null && "_tag" in error && (error._tag === "ApiError" || error._tag === "RequestFailed")

const slowAfterMs = 4000

/** One form at a time: it remembers what is being sent and what came back. */
const useSending = () => {
  const [sending, setSending] = useState(false)
  const [slow, setSlow] = useState(false)
  const [failure, setFailure] = useState<ZepayFailure>()
  useEffect(() => {
    if (!sending) {
      return undefined
    }
    const timer = setTimeout(() => setSlow(true), slowAfterMs)
    return () => {
      clearTimeout(timer)
      setSlow(false)
    }
  }, [sending])
  const send = (work: Promise<unknown>, done: () => void) => {
    setSending(true)
    setFailure(undefined)
    void work.then(done, (error: unknown) => setFailure(isFailure(error) ? error : undefined)).finally(() => setSending(false))
  }
  return { sending, slow, failure, send }
}

const Notice = ({ children }: { readonly children: ReactNode }) => (
  <p role="alert" className="rounded-xl bg-warning/8 px-4 py-3 text-[13px] text-pretty text-warning-foreground">
    {children}
  </p>
)

const Slow = ({ slow }: { readonly slow: boolean }) => (
  <p role="status" className="text-[13px] text-muted-foreground empty:hidden">
    {slow ? "Still trying. Your connection looks slow." : null}
  </p>
)

const LinkFailure = ({ failure }: { readonly failure: ZepayFailure | undefined }) => {
  if (failure === undefined) {
    return null
  }
  return failure._tag === "ApiError" && failure.type === "RateLimited" ? (
    <Notice>You asked for too many links. Open the last one we sent, or wait 15 minutes.</Notice>
  ) : (
    <Failure failure={failure} />
  )
}

const Field = ({ id, label, problem, children }: { readonly id: string; readonly label: string; readonly problem: string | undefined; readonly children: ReactNode }) => (
  <div className="space-y-2">
    <Label htmlFor={id}>{label}</Label>
    {children}
    {problem === undefined ? null : (
      <p id={`${id}-problem`} role="alert" className="text-[13px] text-destructive">
        {problem}
      </p>
    )}
  </div>
)

const EmailForm = ({ typed, sent }: { readonly typed: string; readonly sent: (email: string) => void }) => {
  const [email, setEmail] = useState(typed)
  const [checked, setChecked] = useState(false)
  const { sending, slow, failure, send } = useSending()
  const problem = checked ? emailProblem(email) : undefined
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (emailProblem(email) !== undefined) {
      document.getElementById("email")?.focus()
    } else if (!sending) {
      send(run(sendSignInLink(place, email)), () => sent(normalizeEmail(email)))
    }
  }
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <Field id="email" label="Email" problem={problem}>
        <Input
          id="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          autoFocus
          placeholder="you@company.com"
          readOnly={sending}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          aria-invalid={problem !== undefined}
          aria-describedby={problem === undefined ? undefined : "email-problem"}
        />
      </Field>
      <LinkFailure failure={failure} />
      <Button type="submit" className="w-full" aria-busy={sending}>
        {sending ? <Spinner /> : null}
        {sending ? "Sending your link" : "Email me a sign-in link"}
      </Button>
      <Slow slow={slow} />
    </form>
  )
}

const KeyForm = () => {
  const [key, setKey] = useState("")
  const [checked, setChecked] = useState(false)
  const { sending, slow, failure, send } = useSending()
  const refused = failure?._tag === "ApiError" && failure.type === "Unauthorized"
  const problem = checked ? (keyProblem(key) ?? (refused ? "Zepay does not know this key. Copy it again, or use your email." : undefined)) : undefined
  const submit = (event: FormEvent) => {
    event.preventDefault()
    setChecked(true)
    if (keyProblem(key) !== undefined) {
      document.getElementById("key")?.focus()
    } else if (!sending) {
      send(run(signInWithKey(place, key)), () => window.location.assign("/?console"))
    }
  }
  return (
    <form noValidate onSubmit={submit} className="space-y-4">
      <Field id="key" label="Secret key" problem={problem}>
        <Input
          id="key"
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          readOnly={sending}
          value={key}
          onChange={(event) => setKey(event.target.value)}
          aria-invalid={problem !== undefined}
          aria-describedby={problem === undefined ? undefined : "key-problem"}
        />
      </Field>
      {failure === undefined || refused ? null : <Failure failure={failure} />}
      <Button type="submit" className="w-full" aria-busy={sending}>
        {sending ? <Spinner /> : null}
        Sign in
      </Button>
      <Slow slow={slow} />
    </form>
  )
}

const againAfterSeconds = 30

const Sent = ({ email, change }: { readonly email: string; readonly change: () => void }) => {
  const [left, setLeft] = useState(againAfterSeconds)
  const [again, setAgain] = useState(false)
  const { sending, slow, failure, send } = useSending()
  const inbox = inboxOf(email)
  useEffect(() => {
    if (left === 0) {
      return undefined
    }
    const timer = setTimeout(() => setLeft(left - 1), 1000)
    return () => clearTimeout(timer)
  }, [left])
  const resend = () =>
    send(run(sendSignInLink(place, email)), () => {
      setAgain(true)
      setLeft(againAfterSeconds)
    })
  return (
    <div className="space-y-4">
      <div role="status">
        <p className="text-muted-foreground">{again ? "We sent another link to" : "We sent a link to"}</p>
        <p className="mt-1 font-display text-[20px] leading-tight font-medium tracking-[-0.02em] break-words">{email}</p>
      </div>
      <LinkFailure failure={failure} />
      <div className="space-y-2 pt-2">
        {inbox === undefined ? null : (
          <a href={inbox.url} target="_blank" rel="noreferrer" className={buttonVariants({ className: "w-full" })}>
            Open {inbox.name}
          </a>
        )}
        <Button variant="outline" className="tnum w-full" disabled={left > 0 || sending} onClick={resend}>
          {sending ? <Spinner /> : null}
          {left > 0 ? `Send it again in ${left}s` : "Send it again"}
        </Button>
        <Button variant="ghost" className="w-full text-muted-foreground" onClick={change}>
          Use a different email
        </Button>
      </div>
      <Slow slow={slow} />
      <p className="text-[13px] text-small">Nothing there? Look in your spam folder.</p>
    </div>
  )
}

export interface SignInProps {
  /** The visitor came from a sign-in link that no longer works. */
  readonly linkInvalid: boolean
}

export const SignIn = ({ linkInvalid }: SignInProps) => {
  const [way, setWay] = useState<"email" | "key">("email")
  const [typed, setTyped] = useState("")
  const [sent, setSent] = useState(false)
  const byEmail = way === "email"
  const [lead, rest] = sent
    ? ["Check your inbox.", "The link works once, for 15 minutes."]
    : ["Sign in to Zepay.", byEmail ? "New here? Same button." : "With a secret key."]
  return (
    <div className="flex min-h-dvh flex-col md:grid md:grid-cols-2 md:p-2">
      <title>{sent ? "Check your inbox · Zepay" : "Sign in · Zepay"}</title>
      <header className="flex flex-col px-5 pt-5 pb-8 md:px-12 md:pt-8 md:pb-10">
        <a href="/" aria-label="Zepay" className="-m-1 self-start rounded-lg p-1 outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <Mark />
        </a>
        <h1 className="mt-14 font-display text-[34px] leading-[1.08] font-medium tracking-[-0.035em] text-balance md:my-auto md:text-[52px]">
          <span className="block">{lead}</span>
          <span className="block text-faint">{rest}</span>
        </h1>
      </header>
      <main className="flex flex-1 flex-col rounded-t-2xl bg-background px-5 pt-8 pb-10 shadow-sheet md:justify-center md:rounded-2xl md:px-12">
        <div className="w-full md:mx-auto md:max-w-[420px]">
          {sent ? (
            <Sent email={typed} change={() => setSent(false)} />
          ) : (
            <>
              {linkInvalid && byEmail ? (
                <div className="mb-5">
                  <Notice>That sign-in link was used already or is too old. Ask for a new one.</Notice>
                </div>
              ) : null}
              {byEmail ? (
                <EmailForm
                  typed={typed}
                  sent={(email) => {
                    setTyped(email)
                    setSent(true)
                  }}
                />
              ) : (
                <KeyForm />
              )}
              <Button variant="ghost" className="mt-2 w-full text-muted-foreground" onClick={() => setWay(byEmail ? "key" : "email")}>
                {byEmail ? "Use a secret key instead" : "Use my email instead"}
              </Button>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
