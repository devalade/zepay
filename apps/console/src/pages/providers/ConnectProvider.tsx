import { ArrowLeft02Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons"
import { Link } from "@tanstack/react-router"
import type { ConnectorAccount } from "@zepay/api-spec"
import { askedFieldsOf, credentialFieldsOf } from "@zepay/connectors"
import type { ConnectorDefinition } from "@zepay/connectors"
import type { ConnectorAccountId } from "@zepay/domain"
import { Icon } from "@zepay/kit/parts/icon"
import { BrandMark } from "@zepay/kit/parts/marks"
import { Input } from "@zepay/kit/ui/input"
import { Label } from "@zepay/kit/ui/label"
import { toast } from "@zepay/kit/ui/sonner"
import { Switch } from "@zepay/kit/ui/switch"
import { useState } from "react"
import { useSession, useWrite } from "#data/client.ts"
import { countryName } from "#domain/country.ts"
import { CopyIcon } from "#parts/copy.tsx"
import { Field, noteOf } from "#parts/field.tsx"
import { SheetForm, SheetTop } from "#parts/form-sheet.tsx"
import { choicesFor, credentialsOf, newAccountId, problemsOf, replaceProblemsOf, sendsNews, takesOf, webhookAddressOf, worksIn } from "./provider.ts"
import type { Problems, Typed } from "./provider.ts"

const Choice = ({ definition }: { readonly definition: ConnectorDefinition }) => (
  <li>
    <Link
      to="/providers/new"
      search={{ kind: definition.kind }}
      className="-mx-3 flex min-h-14 items-center gap-3 rounded-xl px-3 py-2 outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <BrandMark brand={definition.logo} name={definition.label} className="size-8 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{definition.label}</span>
        <span className="block truncate text-[13px] text-muted-foreground">{definition.kind === "simulator" ? "Pretend payments, to try things out" : takesOf(definition)}</span>
      </span>
      <Icon icon={ArrowRight01Icon} className="text-faint" />
    </Link>
  </li>
)

export const ChooseProvider = () => {
  const { merchant } = useSession()
  const choices = choicesFor(merchant.country, merchant.mode === "live")
  const near = choices.filter((definition) => worksIn(definition, merchant.country) && definition.kind !== "simulator")
  const others = choices.filter((definition) => !near.includes(definition))
  return (
    <>
      <SheetTop title="Which provider do you use?" text="You need an account with them. The money lands there." />
      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain px-6 py-4">
        {near.length === 0 ? null : (
          <section>
            <h3 className="mb-1 text-[13px] text-muted-foreground">Work in {countryName(merchant.country)}</h3>
            <ul>
              {near.map((definition) => (
                <Choice key={definition.kind} definition={definition} />
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3 className="mb-1 text-[13px] text-muted-foreground">{near.length === 0 ? "Providers" : "Others"}</h3>
          <ul>
            {others.map((definition) => (
              <Choice key={definition.kind} definition={definition} />
            ))}
          </ul>
        </section>
      </div>
    </>
  )
}

interface KeyFieldsProps {
  readonly definition: ConnectorDefinition
  readonly typed: Typed
  readonly sandbox: boolean
  readonly problems: Problems
  readonly change: (typed: Typed) => void
}

const KeyFields = ({ definition, typed, sandbox, problems, change }: KeyFieldsProps) =>
  askedFieldsOf(definition, sandbox).map((field, index) => (
    <Field key={field.name} id={`key-${field.name}`} label={field.label} optional={field.optional} problem={problems[field.name]} hint={field.hint}>
      <Input
        id={`key-${field.name}`}
        type={field.secret ? "password" : "text"}
        autoComplete="off"
        autoFocus={index === 0}
        spellCheck={false}
        value={typed[field.name] ?? ""}
        aria-invalid={problems[field.name] !== undefined}
        aria-describedby={noteOf(`key-${field.name}`)}
        onChange={(event) => change({ ...typed, [field.name]: event.target.value })}
      />
    </Field>
  ))

const none: Problems = {}

const WebhookAddress = ({ definition, id }: { readonly definition: ConnectorDefinition; readonly id: ConnectorAccountId }) => {
  const address = webhookAddressOf(definition.kind, id)
  return (
    <section className="rounded-xl bg-muted px-4 py-3.5">
      <h3 className="text-[13px] font-medium">First, tell {definition.label} where to send news</h3>
      <p className="mt-0.5 text-[13px] text-pretty text-muted-foreground">In their dashboard, add this as a webhook address.</p>
      <div className="mt-2.5 flex items-center gap-1 rounded-lg border bg-background py-1 pr-1 pl-3">
        <span className="min-w-0 flex-1 truncate text-[13px]">{address}</span>
        <CopyIcon text={address} label="Copy the webhook address" />
      </div>
    </section>
  )
}

const SandboxSwitch = ({ sandbox, change }: { readonly sandbox: boolean; readonly change: (sandbox: boolean) => void }) => (
  <div className="flex items-center justify-between gap-4">
    <Label htmlFor="sandbox">These are sandbox keys</Label>
    <Switch id="sandbox" checked={sandbox} onCheckedChange={change} />
  </div>
)

export interface ConnectProviderProps {
  readonly definition: ConnectorDefinition
  /** Another account with the same provider needs a name to tell them apart. */
  readonly another: boolean
  readonly connected: (id: ConnectorAccountId) => void
}

export const ConnectProvider = ({ definition, another, connected }: ConnectProviderProps) => {
  const { merchant } = useSession()
  const [id, setId] = useState(newAccountId)
  const [typed, setTyped] = useState<Typed>({})
  const [name, setName] = useState("")
  const [sandbox, setSandbox] = useState(merchant.mode === "test")
  const [checked, setChecked] = useState(false)
  const credentials = credentialsOf(definition, typed, sandbox)
  const connect = useWrite(
    (zepay, account: { readonly id: ConnectorAccountId }) =>
      zepay.connectorAccounts.create({
        id: account.id,
        connector: definition.kind,
        credentials,
        ...(name.trim() === "" ? undefined : { label: name.trim() })
      }),
    ["connectors"],
    (account) => {
      toast.success(`${account.label ?? definition.label} is connected and takes payments`)
      connected(account.id)
    }
  )
  const problems = problemsOf(definition, credentials)
  const fields = credentialFieldsOf(definition)
  const nameless = checked && another && name.trim() === ""
  return (
    <SheetForm
      title={`Connect ${definition.label}`}
      text={
        <Link to="/providers/new" search={{}} className="inline-flex items-center gap-1 rounded outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
          <Icon icon={ArrowLeft02Icon} className="size-3.5" />
          All providers
        </Link>
      }
      save={fields.length === 0 ? "Turn it on" : `Check and connect`}
      busy={connect.isPending}
      failure={connect.error}
      changed={name !== "" || Object.values(typed).some((value) => value !== "")}
      submit={() => {
        setChecked(true)
        if (Object.keys(problems).length === 0 && !(another && name.trim() === "")) {
          connect.mutate(
            { id },
            {
              // The address was used by someone else's account: take a new one.
              onError: (failure) => {
                if (failure._tag === "ApiError" && failure.type === "ValidationFailed" && failure.message.includes("id")) {
                  setId(newAccountId())
                }
              }
            }
          )
        }
      }}
    >
      {fields.length === 0 ? (
        <p className="text-pretty text-muted-foreground">It answers like a provider, but no money moves. Use it to try your payment pages before you connect a real one.</p>
      ) : (
        <>
          {sendsNews(definition) ? <WebhookAddress definition={definition} id={id} /> : null}
          {definition.sandboxBaseUrl === undefined ? null : <SandboxSwitch sandbox={sandbox} change={setSandbox} />}
          <KeyFields definition={definition} typed={typed} sandbox={sandbox} problems={checked ? problems : none} change={setTyped} />
        </>
      )}
      {another ? (
        <Field id="account-name" label="Name" problem={nameless ? "Name it, so you can tell your accounts apart." : undefined}>
          <Input id="account-name" value={name} aria-invalid={nameless} placeholder={`${definition.label}, second shop`} onChange={(event) => setName(event.target.value)} />
        </Field>
      ) : null}
    </SheetForm>
  )
}

export interface ReplaceKeysProps {
  readonly account: ConnectorAccount
  readonly definition: ConnectorDefinition
  readonly close: () => void
}

/** Pastes new keys over the old ones. Keys left empty stay as they are. */
export const ReplaceKeys = ({ account, definition, close }: ReplaceKeysProps) => {
  const [typed, setTyped] = useState<Typed>({})
  const [checked, setChecked] = useState(false)
  const before = account.sandbox ?? false
  const [sandbox, setSandbox] = useState(before)
  const moved = sandbox !== before
  const pasted = credentialsOf(definition, typed, sandbox)
  const empty = !moved && Object.values(typed).every((value) => value.trim() === "")
  const problems = replaceProblemsOf(definition, pasted, moved)
  // An empty host takes the sandbox's away.
  const credentials = moved && !sandbox ? { ...pasted, baseUrl: "" } : pasted
  const replace = useWrite((zepay) => zepay.connectorAccounts.update(account.id, { credentials }), ["connectors"], () => {
    toast.success("New keys saved")
    close()
  })
  return (
    <SheetForm
      title="Replace the keys"
      text={moved ? `Paste the ${sandbox ? "sandbox" : "live"} keys. The old ones stop being used.` : "Paste only the ones that changed. The others stay."}
      save="Check and save"
      busy={replace.isPending}
      failure={replace.error}
      changed={!empty}
      submit={() => {
        setChecked(true)
        if (!empty && Object.keys(problems).length === 0) {
          replace.mutate()
        }
      }}
    >
      {definition.sandboxBaseUrl === undefined ? null : <SandboxSwitch sandbox={sandbox} change={setSandbox} />}
      <KeyFields definition={definition} typed={typed} sandbox={sandbox} problems={checked ? problems : none} change={setTyped} />
      {checked && empty ? (
        <p role="alert" className="text-[13px] text-destructive">
          Paste at least one key.
        </p>
      ) : null}
    </SheetForm>
  )
}
