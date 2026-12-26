/** One payment sorted to one provider: who can take it, who does, and where every moving part is at a moment. */
export interface Provider {
  readonly kind: string
  readonly name: string
  readonly brand: string
}

// Kept here in full, because the definitions they come from would bring every adapter to the browser. A test compares the two.
export const providers: ReadonlyArray<Provider> = [
  { kind: "stripe", name: "Stripe", brand: "stripe" },
  { kind: "adyen", name: "Adyen", brand: "adyen" },
  { kind: "checkout", name: "Checkout.com", brand: "checkout" },
  { kind: "paystack", name: "Paystack", brand: "paystack" },
  { kind: "flutterwave", name: "Flutterwave", brand: "flutterwave" },
  { kind: "pawapay", name: "pawaPay", brand: "pawapay" },
  { kind: "fedapay", name: "FedaPay", brand: "fedapay" },
  { kind: "feexpay", name: "FeexPay", brand: "feexpay" },
  { kind: "payplus", name: "PayPlus Africa", brand: "payplus" },
  { kind: "kkiapay", name: "KkiaPay", brand: "kkiapay" }
]

export interface Sale {
  readonly mark: "card" | "mtn" | "mpesa"
  readonly name: string
  readonly method: "card" | "mobile_money"
  readonly currency: "EUR" | "XOF" | "NGN" | "KES"
  readonly amount: string
  readonly country: "FR" | "BJ" | "NG" | "KE"
  /** Everyone who can take it. The first is only where the drawing starts: each new payment goes to the next one. */
  readonly takers: readonly [string, ...ReadonlyArray<string>]
}

export const firstSale: Sale = {
  mark: "card",
  name: "Card",
  method: "card",
  currency: "EUR",
  amount: "48",
  country: "FR",
  takers: ["adyen", "flutterwave", "stripe", "checkout"]
}

export const sales: ReadonlyArray<Sale> = [
  firstSale,
  {
    mark: "mtn",
    name: "MTN",
    method: "mobile_money",
    currency: "XOF",
    amount: "5,000",
    country: "BJ",
    takers: ["payplus", "fedapay", "flutterwave", "kkiapay", "pawapay", "feexpay"]
  },
  {
    mark: "card",
    name: "Card",
    method: "card",
    currency: "NGN",
    amount: "12,000",
    country: "NG",
    takers: ["flutterwave", "checkout", "paystack"]
  },
  {
    mark: "mpesa",
    name: "M-Pesa",
    method: "mobile_money",
    currency: "KES",
    amount: "1,500",
    country: "KE",
    takers: ["pawapay", "paystack", "flutterwave"]
  }
]

/** The payment that follows when they are sent one after the other, over and over. */
export const saleAfter = (sale: Sale): Sale => sales[(sales.indexOf(sale) + 1) % sales.length] ?? firstSale

/** Who gets the payment on this turn. Which one approves best differs per seller, so the drawing favours nobody. */
export const takerOf = (sale: Sale, turn: number): string => sale.takers[turn % sale.takers.length] ?? sale.takers[0]

// The sorter is measured along the wall, out from it towards the viewer, and up.
export interface Place {
  readonly along: number
  readonly out: number
  readonly up: number
}

/** Where the lift stops. */
export type Stop = Pick<Place, "along" | "up">

export const columns = 5
export const pitch = 100
export const floors = { upper: 198, lower: 48 } as const
export const dock = 250
export const cradleOut = 22
export const doorOut = { back: 138, front: 182 } as const

const startOut = 236
const readingOut = 160
const stowedOut = -18

export const bayOf = (index: number): Stop => ({
  along: pitch / 2 + (index % columns) * pitch,
  up: index < columns ? floors.upper : floors.lower
})

export interface Pose {
  readonly lift: Stop
  readonly parcel: Place
  readonly shown: number
  /** How far each provider's shutter is up, from 0 to 1. */
  readonly open: ReadonlyArray<number>
  /** The parcel has left the belt for the lift, so the rail and the mast are part of its path. */
  readonly loaded: boolean
  /** The lift is at the provider that gets the payment. */
  readonly arrived: boolean
}

/** A payment at one place on its way. */
export interface Shown {
  readonly sale: Sale
  readonly pose: Pose
}

export interface Run {
  readonly sale: Sale
  readonly taker: string
  /** What was on show when this payment came in. Everything moves on from there. */
  readonly before: Shown | undefined
}

const clearMs = 220
const enterMs = 750
const readMs = 420
const loadMs = 750
const settleMs = 120
const stowMs = 520
const shutterMs = 460

const shutterAt = 620
const loadAt = enterMs + readMs
const leaveAt = loadAt + loadMs + settleMs

const clamp = (value: number): number => Math.min(1, Math.max(0, value))
const between = (from: number, to: number, share: number): number => from + (to - from) * share
const smooth = (share: number): number => {
  const at = clamp(share)
  return at * at * at * (at * (at * 6 - 15) + 10)
}
const since = (ms: number, start: number, length: number): number => smooth((ms - start) / length)

const indexOf = (kind: string): number => Math.max(0, providers.findIndex((provider) => provider.kind === kind))

const travelMsOf = (taker: string): number => {
  const bay = bayOf(indexOf(taker))
  return 420 + Math.hypot(bay.along - dock, bay.up - floors.lower) * 2.6
}

export const lengthOf = (run: Run): number => leaveAt + travelMsOf(run.taker) + stowMs

export const poseAt = (run: Run, ms: number): Pose => {
  const bay = bayOf(indexOf(run.taker))
  const home = { along: dock, up: floors.lower }
  const from = run.before?.pose.lift ?? home
  const homeward = since(ms, clearMs, loadAt - clearMs)
  const travel = since(ms, leaveAt, travelMsOf(run.taker))
  const stow = since(ms, leaveAt + travelMsOf(run.taker), stowMs)
  const lift = {
    along: between(between(from.along, home.along, homeward), bay.along, travel),
    up: between(between(from.up, home.up, homeward), bay.up, travel)
  }
  const loaded = ms >= leaveAt
  const arriving = between(between(startOut, readingOut, since(ms, 0, enterMs)), cradleOut, since(ms, loadAt, loadMs))
  return {
    lift,
    parcel: {
      along: loaded ? lift.along : dock,
      out: between(arriving, stowedOut, stow),
      up: loaded ? lift.up : floors.lower
    },
    shown: clamp(ms / clearMs),
    open: providers.map(({ kind }, index) =>
      between(run.before?.pose.open[index] ?? 1, run.sale.takers.includes(kind) ? 1 : 0, since(ms, shutterAt + (index % columns) * 35, shutterMs))
    ),
    loaded,
    arrived: ms >= leaveAt + travelMsOf(run.taker)
  }
}

export interface Verdict {
  readonly lead: string
  readonly rest: string
}

export const verdictOf = (run: Run, ms: number): Verdict => {
  const count = run.sale.takers.length
  if (ms < loadAt) {
    return { lead: `${run.sale.name}, ${run.sale.currency} ${run.sale.amount}.`, rest: "Who can take it?" }
  }
  if (ms < lengthOf(run)) {
    return { lead: `${count} of ${providers.length} can take it.`, rest: "Zepay picks one." }
  }
  return { lead: `Sent to ${providers[indexOf(run.taker)]?.name ?? run.taker}.`, rest: `${count - 1} others could take it too.` }
}
