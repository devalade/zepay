import type { WebhookEndpoint, WebhookEventName } from "@zepay/api-spec"
import { isWebhookAddress } from "@zepay/api-spec"
import type { WebhookId } from "@zepay/domain"
import { Checkbox } from "@zepay/kit/ui/checkbox"
import { Input } from "@zepay/kit/ui/input"
import { Label } from "@zepay/kit/ui/label"
import { toast } from "@zepay/kit/ui/sonner"
import { Effect } from "effect"
import { useState } from "react"
import { useWrite } from "#data/client.ts"
import { Field, noteOf } from "#parts/field.tsx"
import { SheetForm } from "#parts/form-sheet.tsx"
import { eventGroups, everyEvent } from "./webhook.ts"

export interface EndpointFormProps {
  /** The endpoint being edited. A new one when left out. */
  readonly endpoint?: WebhookEndpoint
  readonly saved: (id: WebhookId) => void
}

export const EndpointForm = ({ endpoint, saved }: EndpointFormProps) => {
  const [first] = useState(() => ({ url: endpoint?.url ?? "", events: new Set(endpoint?.events ?? everyEvent) }))
  const [draft, setDraft] = useState(first)
  const [checked, setChecked] = useState(false)
  const url = draft.url.trim()
  const badAddress = checked && !isWebhookAddress(url)
  const [event, ...others] = everyEvent.filter((name) => draft.events.has(name))
  const save = useWrite(
    (zepay, events: WebhookEndpoint["events"]) =>
      endpoint === undefined
        ? zepay.webhooks.createEndpoint({ url, events }).pipe(Effect.map((created) => created.endpoint))
        : zepay.webhooks.updateEndpoint(endpoint.id, { url, events }),
    ["webhooks"],
    (result) => {
      toast.success(endpoint === undefined ? "Endpoint added" : "Endpoint saved")
      saved(result.id)
    }
  )
  const toggle = (names: ReadonlyArray<WebhookEventName>, on: boolean) => {
    const events = new Set(draft.events)
    for (const name of names) {
      if (on) {
        events.add(name)
      } else {
        events.delete(name)
      }
    }
    setDraft({ ...draft, events })
  }
  return (
    <SheetForm
      title={endpoint === undefined ? "Add an endpoint" : "Edit the endpoint"}
      text="We call your server when something happens."
      save={endpoint === undefined ? "Add endpoint" : "Save"}
      busy={save.isPending}
      failure={save.error}
      changed={draft !== first}
      submit={() => {
        setChecked(true)
        if (isWebhookAddress(url) && event !== undefined) {
          save.mutate([event, ...others])
        }
      }}
    >
      <Field id="endpoint-url" label="Address" problem={badAddress ? "Enter a full address, starting with https://." : undefined}>
        <Input
          id="endpoint-url"
          type="url"
          inputMode="url"
          autoComplete="off"
          autoFocus
          spellCheck={false}
          placeholder="https://your-app.com/webhooks/zepay"
          value={draft.url}
          aria-invalid={badAddress}
          aria-describedby={noteOf("endpoint-url")}
          onChange={(change) => setDraft({ ...draft, url: change.target.value })}
        />
      </Field>
      {eventGroups.map((group) => {
        const names: ReadonlyArray<WebhookEventName> = group.events.map((entry) => entry.name)
        const chosen = names.filter((name) => draft.events.has(name)).length
        return (
          <fieldset key={group.title}>
            <legend className="sr-only">{group.title}</legend>
            <Label className="border-b pb-2.5">
              <Checkbox checked={chosen === names.length} indeterminate={chosen > 0 && chosen < names.length} onCheckedChange={(on) => toggle(names, on)} />
              {group.title}
            </Label>
            <ul className="pt-1.5">
              {group.events.map((entry) => (
                <li key={entry.name}>
                  <Label className="flex min-h-9 flex-wrap items-center gap-x-2.5 gap-y-0 font-normal">
                    <Checkbox checked={draft.events.has(entry.name)} onCheckedChange={(on) => toggle([entry.name], on)} />
                    {entry.words}
                    <code className="ml-auto font-mono text-[12px] text-small">{entry.name}</code>
                  </Label>
                </li>
              ))}
            </ul>
          </fieldset>
        )
      })}
      {checked && event === undefined ? (
        <p role="alert" className="text-[13px] text-destructive">
          Pick at least one event.
        </p>
      ) : null}
    </SheetForm>
  )
}
