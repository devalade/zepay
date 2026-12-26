import { Add01Icon, Delete02Icon, Key01Icon } from "@hugeicons/core-free-icons"
import type { SellerApiKey, SellerApiKeyCreated, SellerApiKeyKind } from "@zepay/api-spec"
import { Headline } from "@zepay/kit/parts/headline"
import { Icon } from "@zepay/kit/parts/icon"
import { Button } from "@zepay/kit/ui/button"
import { SheetFooter } from "@zepay/kit/ui/sheet"
import { toast } from "@zepay/kit/ui/sonner"
import { useMemo, useState } from "react"
import { useRead, useWrite } from "#data/client.ts"
import { dayWithin } from "#domain/when.ts"
import { count } from "#domain/words.ts"
import { ChoiceCards } from "#parts/choice-cards.tsx"
import type { ChoiceCard } from "#parts/choice-cards.tsx"
import { Confirm } from "#parts/confirm.tsx"
import { CopyButton } from "#parts/copy.tsx"
import { DeveloperTabs } from "#parts/developer-tabs.tsx"
import { Empty, Failure } from "#parts/failure.tsx"
import { FormSheet, SheetForm, SheetTop } from "#parts/form-sheet.tsx"
import { IconAction } from "#parts/icon-action.tsx"
import { LoadingRows } from "#parts/loading.tsx"
import { Status } from "#parts/status.tsx"
import { Quickstart } from "./Quickstart.tsx"

const kindName = { secret: "Secret key", publishable: "Publishable key" } as const satisfies Record<SellerApiKeyKind, string>

const kinds: ReadonlyArray<ChoiceCard<SellerApiKeyKind>> = [
  { value: "secret", title: "Secret key", text: "For your server. It can do everything." },
  { value: "publishable", title: "Publishable key", text: "For your pages and apps. Shoppers may see it." }
]

const isOn = (key: SellerApiKey): boolean => key.status === "active"

const NewKey = ({ close }: { readonly close: () => void }) => {
  const [kind, setKind] = useState<SellerApiKeyKind>("secret")
  const [made, setMade] = useState<SellerApiKeyCreated>()
  const create = useWrite((zepay) => zepay.apiKeys.create({ kind }), ["keys"], setMade)
  if (made !== undefined) {
    return (
      <>
        <SheetTop title="Copy your key now" text="You will not see it again. If you lose it, make another one." />
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          <p className="rounded-xl bg-muted px-4 py-3.5 font-mono text-[13px] leading-relaxed break-all select-all">{made.plaintext}</p>
        </div>
        <SheetFooter className="flex-row border-t p-4">
          <Button variant="outline" onClick={close}>
            Done
          </Button>
          <CopyButton text={made.plaintext} className="flex-1">
            Copy key
          </CopyButton>
        </SheetFooter>
      </>
    )
  }
  return (
    <SheetForm title="New test key" text="Test keys never move money." save="Create key" busy={create.isPending} failure={create.error} changed={false} submit={() => create.mutate()}>
      <ChoiceCards label="Kind of key" name="kind" value={kind} choices={kinds} change={setKind} />
    </SheetForm>
  )
}

const Row = ({ row, revoke }: { readonly row: SellerApiKey; readonly revoke: () => void }) => (
  <li className="grid min-h-[72px] grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-x-3.5 border-t px-5 py-2.5 md:gap-x-5 md:px-8">
    <span className="flex size-9 items-center justify-center rounded-[10px] border text-muted-foreground">
      <Icon icon={Key01Icon} />
    </span>
    <span className="min-w-0">
      <span className={isOn(row) ? "block truncate font-medium" : "block truncate text-muted-foreground"}>
        {row.mode === "live" ? "Live" : "Test"} {kindName[row.kind].toLowerCase()}
      </span>
      <span className="block truncate text-[13px] text-muted-foreground">
        <span className="font-mono text-[12.5px]">{row.prefix}…</span>, made {dayWithin(row.createdAt)}
      </span>
    </span>
    {isOn(row) ? <IconAction label={`Stop ${row.prefix}`} icon={Delete02Icon} press={revoke} /> : <Status label="Stopped" tone="quiet" />}
  </li>
)

export const Keys = () => {
  const keys = useRead(["keys"], (zepay) => zepay.apiKeys.list({ limit: 100 }))
  const [adding, setAdding] = useState(false)
  const [stopping, setStopping] = useState<SellerApiKey>()
  const [asking, setAsking] = useState(false)
  const rows = useMemo(() => (keys.data?.data ?? []).toSorted((left, right) => Number(isOn(right)) - Number(isOn(left))), [keys.data])
  const working = rows.filter(isOn)
  const live = working.filter((key) => key.mode === "live").length
  const loaded = keys.data !== undefined
  const revoke = useWrite((zepay, key: SellerApiKey) => zepay.apiKeys.revoke(key.id), ["keys"], () => {
    setAsking(false)
    toast.success("Key stopped")
  })
  return (
    <div data-scroll-restoration-id="keys" className="h-full overflow-y-auto overscroll-contain pb-14">
      <DeveloperTabs />
      <Headline
        lead={loaded ? (working.length === 0 ? "No keys yet." : `${count(working.length, "key")} in use.`) : "\u00a0"}
        rest={loaded ? (live === 0 ? "Zepay gives you live keys when you are ready to sell." : `${live} of them move real money.`) : "\u00a0"}
      >
        <Button onClick={() => setAdding(true)}>
          <Icon icon={Add01Icon} />
          New test key
        </Button>
      </Headline>
      {loaded ? (
        rows.length === 0 ? (
          <Empty>Your app needs a key to call Zepay.</Empty>
        ) : (
          <ul className="border-b">
            {rows.map((key) => (
              <Row
                key={key.id}
                row={key}
                revoke={() => {
                  revoke.reset()
                  setStopping(key)
                  setAsking(true)
                }}
              />
            ))}
          </ul>
        )
      ) : keys.error === null ? (
        <LoadingRows />
      ) : (
        <Failure failure={keys.error} again={() => void keys.refetch()} className="mx-5 md:mx-8" />
      )}
      <Quickstart />
      <Confirm
        open={asking}
        close={() => setAsking(false)}
        title={`Stop ${stopping?.prefix ?? "this key"}?`}
        text={
          stopping?.mode === "live"
            ? "Your app stops taking real payments with it at once. It cannot be turned on again."
            : "Your app stops working with it at once. It cannot be turned on again."
        }
        yes="Stop the key"
        no="Keep it"
        danger
        busy={revoke.isPending}
        failure={revoke.error}
        confirm={() => {
          if (stopping !== undefined) {
            revoke.mutate(stopping)
          }
        }}
      />
      <FormSheet open={adding} close={() => setAdding(false)}>
        <NewKey close={() => setAdding(false)} />
      </FormSheet>
    </div>
  )
}
