import { Sheet, SheetContent, SheetTitle } from "@zepay/kit/ui/sheet"
import { useEffect, useRef, useState } from "react"
import type { ReactNode } from "react"
import { useWide } from "./wide.ts"

export interface BesideProps<Id extends string> {
  /** What the open record is called, for a screen reader. */
  readonly label: string
  readonly openId: Id | undefined
  /** The ids on screen, in order, so the arrow keys can walk through them. */
  readonly ids: ReadonlyArray<Id>
  readonly go: (id: Id | undefined) => void
  readonly detail: (id: Id, close: () => void) => ReactNode
  readonly children: ReactNode
}

const busyWithKeys = "input, textarea, select, [role=dialog], [role=listbox], [role=menu], [role=tablist], [role=combobox]"

/**
 * A list with one record open beside it, so the merchant never loses their
 * place. On a narrow screen the record covers the list as a sheet.
 */
export const Beside = <Id extends string>({ label, openId, ids, go, detail, children }: BesideProps<Id>) => {
  const wide = useWide(1100)
  const list = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  // The sheet keeps drawing the last record while it slides away.
  const [lastId, setLastId] = useState(openId)
  if (openId !== undefined && openId !== lastId) {
    setLastId(openId)
  }
  const close = () => go(undefined)

  useEffect(() => {
    if (!wide) {
      return undefined
    }
    const press = (event: KeyboardEvent) => {
      const focused = document.activeElement
      if (event.defaultPrevented || focused?.closest(busyWithKeys)) {
        return
      }
      if (event.key === "Escape" && openId !== undefined) {
        go(undefined)
        return
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
        return
      }
      const here = openId === undefined ? -1 : ids.indexOf(openId)
      const next = ids[here + (event.key === "ArrowDown" ? 1 : -1)]
      event.preventDefault()
      if (next !== undefined) {
        go(next)
      }
    }
    addEventListener("keydown", press)
    return () => removeEventListener("keydown", press)
  }, [wide, openId, ids, go])

  useEffect(() => {
    if (wide && openId !== undefined) {
      list.current?.querySelector(`[data-id="${CSS.escape(openId)}"]`)?.scrollIntoView({ block: "nearest" })
    }
  }, [wide, openId])

  return (
    <div className="flex h-full">
      <div
        ref={list}
        data-scroll-restoration-id={label}
        className="flex h-full min-w-0 flex-1 scroll-pt-14 flex-col overflow-y-auto overscroll-contain pb-10"
      >
        {children}
      </div>
      {wide && openId !== undefined ? (
        <aside
          aria-label={label}
          className="h-full w-[380px] shrink-0 border-l duration-150 animate-in fade-in slide-in-from-right-2 xl:w-[420px]"
        >
          {detail(openId, close)}
        </aside>
      ) : null}
      {wide ? null : (
        <Sheet
          open={openId !== undefined}
          onOpenChange={(open) => {
            if (!open) {
              close()
            }
          }}
        >
          <SheetContent side="right" initialFocus={title} showCloseButton={false} className="w-full! max-w-none! gap-0 sm:w-[440px]!">
            <SheetTitle ref={title} tabIndex={-1} className="sr-only">
              {label}
            </SheetTitle>
            {lastId === undefined ? null : detail(lastId, close)}
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}
