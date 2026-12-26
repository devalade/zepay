import {
  ArrowLeftRightIcon,
  Logout03Icon,
  MoreHorizontalIcon,
  Search01Icon,
  UnfoldMoreIcon
} from "@hugeicons/core-free-icons"
import { Link, Outlet, useNavigate, useRouterState } from "@tanstack/react-router"
import { Icon } from "@zepay/kit/parts/icon"
import { CountryFlag } from "@zepay/kit/parts/marks"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@zepay/kit/ui/dropdown-menu"
import { toast, Toaster } from "@zepay/kit/ui/sonner"
import { TooltipProvider } from "@zepay/kit/ui/tooltip"
import { cn } from "cn"
import { useEffect, useState } from "react"
import { useMerchant, useRead, useSession, useWrite } from "#data/client.ts"
import { countryLabel } from "#domain/country.ts"
import { CopyIcon } from "#parts/copy.tsx"
import { shortId } from "#domain/words.ts"
import { Find } from "./Find.tsx"
import { leave } from "./leave.ts"
import { developers, home, payments, payouts, places, products, providers, settings, subscriptions } from "./places.ts"
import type { Place } from "./places.ts"

const useHere = (): ((place: Place) => boolean) => {
  const path = useRouterState({ select: (state) => state.location.pathname })
  return ({ to }) => (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`))
}

/** Opens the other mode from Home: a record that is open here does not exist there. */
const SwitchMode = ({ className }: { readonly className?: string }) => {
  const { demo, keyHint } = useSession()
  const merchant = useMerchant()
  const other = merchant.mode === "live" ? "test" : "live"
  const change = useWrite(
    (zepay) => zepay.auth.switchMode(other),
    [],
    () => window.location.assign("/")
  )
  return demo || keyHint !== undefined || !merchant.live ? null : (
    <DropdownMenuItem
      className={className}
      onClick={() => change.mutate(undefined, { onError: (failure) => toast.error(failure.message) })}
    >
      <Icon icon={ArrowLeftRightIcon} />
      Switch to {other}
    </DropdownMenuItem>
  )
}

const Account = () => {
  const { demo, keyHint } = useSession()
  const merchant = useMerchant()
  const mode = demo ? "Demo" : merchant.mode === "live" ? "Live" : "Test mode"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="mb-4 flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none hover:bg-foreground/4 focus-visible:ring-3 focus-visible:ring-ring/50 data-popup-open:bg-foreground/4">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-primary font-display text-[13px] font-semibold text-primary-foreground uppercase">
          {merchant.name.trim().charAt(0)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-medium">{merchant.name}</span>
          <span className={cn("block text-[11px]", mode === "Live" ? "text-success-foreground" : "text-muted-foreground")}>{mode}</span>
        </span>
        <Icon icon={UnfoldMoreIcon} className="size-3.5 text-faint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <div className="space-y-1.5 px-2 py-2 text-[13px]">
          <p className="font-medium text-pretty">{merchant.name}</p>
          <p className="flex items-center gap-2 text-muted-foreground">
            <CountryFlag country={merchant.country} />
            {countryLabel(merchant.country)}
          </p>
          <p className="flex items-center gap-1 text-muted-foreground">
            {shortId(merchant.id)}
            <CopyIcon text={merchant.id} label="Copy merchant ID" />
          </p>
          {keyHint === undefined ? null : <p className="text-muted-foreground">Signed in with {keyHint}</p>}
        </div>
        <DropdownMenuSeparator />
        <SwitchMode />
        <DropdownMenuItem onClick={leave}>
          <Icon icon={Logout03Icon} />
          {demo ? "Leave the demo" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const NeedsYou = () => {
  const counts = useRead(["payments", "counts"], (zepay) => zepay.payments.counts())
  const waiting = counts.data?.needsYou ?? 0
  return waiting === 0 ? null : (
    <span className="tnum ml-auto text-[11px] font-medium text-warning-foreground" title="Payments that need you">
      {waiting}
    </span>
  )
}

const phoneItem = "flex h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground outline-none focus-visible:bg-muted"

/** The frame every page sits in: the menu on a soft grey frame, the work on one white sheet. */
export const Shell = () => {
  const [finding, setFinding] = useState(false)
  const isHere = useHere()
  const navigate = useNavigate()

  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        setFinding((open) => !open)
      }
    }
    addEventListener("keydown", press)
    return () => removeEventListener("keydown", press)
  }, [])

  return (
    <TooltipProvider>
      <div className="flex h-dvh flex-col md:flex-row">
        <a href="#main" className="sr-only z-50 rounded-lg bg-background px-3 py-2 focus:not-sr-only focus:absolute focus:top-3 focus:left-3">
          Skip to content
        </a>
        <aside className="hidden w-[216px] shrink-0 flex-col px-3 pt-4 pb-3 md:flex">
          <Account />
          <button
            type="button"
            onClick={() => setFinding(true)}
            className="mb-3 flex h-8 items-center gap-2 rounded-lg bg-background/70 px-2.5 text-[13px] text-muted-foreground shadow-[0_0_0_1px_var(--border)] outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Icon icon={Search01Icon} className="size-3.5" />
            Find
            <kbd className="ml-auto font-sans text-[11px] text-small">⌘K</kbd>
          </button>
          <nav aria-label="Main" className="flex flex-1 flex-col">
            {places.map((place) => (
              <Link
                key={place.to}
                to={place.to}
                aria-current={isHere(place) ? "page" : undefined}
                className={cn(
                  "flex h-8 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                  isHere(place) && "bg-background font-medium text-foreground shadow-selected",
                  place === settings && "mt-auto"
                )}
              >
                <Icon icon={place.icon} className={isHere(place) ? "text-primary" : ""} />
                {place.label}
                {place === payments ? <NeedsYou /> : null}
              </Link>
            ))}
          </nav>
        </aside>
        <main id="main" className="min-h-0 min-w-0 flex-1 overflow-hidden bg-background md:my-2 md:mr-2 md:rounded-2xl md:shadow-sheet">
          <Outlet />
        </main>
        <nav aria-label="Main, phone" className="flex shrink-0 border-t bg-background px-1 pb-[env(safe-area-inset-bottom)] md:hidden">
          {[home, payments, products, payouts].map((place) => (
            <Link key={place.to} to={place.to} aria-current={isHere(place) ? "page" : undefined} className={cn(phoneItem, isHere(place) && "font-medium text-primary")}>
              <Icon icon={place.icon} className="size-5" />
              {place.label}
            </Link>
          ))}
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(phoneItem, [subscriptions, providers, developers, settings].some(isHere) && "font-medium text-primary")}>
              <Icon icon={MoreHorizontalIcon} className="size-5" />
              More
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" side="top" className="w-52">
              <DropdownMenuItem className="h-10" onClick={() => setFinding(true)}>
                <Icon icon={Search01Icon} />
                Find
              </DropdownMenuItem>
              {[subscriptions, providers, developers, settings].map((place) => (
                <DropdownMenuItem
                  key={place.to}
                  className="h-10"
                  onClick={() => {
                    void navigate({ to: place.to })
                  }}
                >
                  <Icon icon={place.icon} />
                  {place.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <SwitchMode className="h-10" />
              <DropdownMenuItem className="h-10" onClick={leave}>
                <Icon icon={Logout03Icon} />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </nav>
      </div>
      <Find open={finding} setOpen={setFinding} />
      <Toaster position="bottom-center" mobileOffset={{ bottom: 84 }} />
    </TooltipProvider>
  )
}
