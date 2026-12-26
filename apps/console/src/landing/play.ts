/** A payment played out on the landing page: who is asked, in order, and what each one answers. */
export interface Player {
  readonly brand: string
  readonly name: string
}

export type Answer = "asking" | "silent" | "paid"

export interface Moment {
  readonly player: number
  readonly answer: Answer
}

export const players: ReadonlyArray<Player> = [
  { brand: "fedapay", name: "FedaPay" },
  { brand: "kkiapay", name: "KkiaPay" },
  { brand: "feexpay", name: "FeexPay" }
]

/** What is played by itself, over and over: who is down each time. */
export const scenarios: readonly [ReadonlySet<string>, ...ReadonlyArray<ReadonlySet<string>>] = [
  new Set(["fedapay"]),
  new Set(),
  new Set(["fedapay", "kkiapay"])
]

export const scenarioAt = (round: number): ReadonlySet<string> => scenarios[round % scenarios.length] ?? scenarios[0]

/** Each provider is asked in turn until one takes the payment. Nobody after that is asked. */
export const play = (down: ReadonlySet<string>): ReadonlyArray<Moment> => {
  const taker = players.findIndex(({ brand }) => !down.has(brand))
  const asked = taker === -1 ? players : players.slice(0, taker + 1)
  return asked.flatMap((_, player): ReadonlyArray<Moment> => [
    { player, answer: "asking" },
    { player, answer: player === taker ? "paid" : "silent" }
  ])
}

export type Standing = Answer | "waiting" | "spared"

/** Where one provider stands at a moment. `spared` is a provider nobody had to ask. */
export const standingOf = (player: number, now: Moment | undefined): Standing => {
  if (now === undefined || player > now.player) {
    return now?.answer === "paid" ? "spared" : "waiting"
  }
  return player < now.player ? "silent" : now.answer
}

export interface Verdict {
  readonly lead: string
  readonly rest: string
}

const tries = ["first", "second", "third"]

export const verdictOf = (moments: ReadonlyArray<Moment>, now: Moment | undefined): Verdict => {
  const at = now === undefined ? undefined : players[now.player]
  if (now === undefined || at === undefined) {
    return { lead: "Your shopper presses Pay.", rest: "Zepay picks a provider." }
  }
  const over = now === moments.at(-1)
  if (now.answer === "paid") {
    return { lead: `Paid with ${at.name}.`, rest: `On the ${tries[now.player] ?? "last"} try.` }
  }
  if (now.answer === "silent") {
    return over ? { lead: "Not paid.", rest: "Nobody was charged." } : { lead: `${at.name} is down.`, rest: "Zepay asks the next one." }
  }
  return { lead: `Asking ${at.name}.`, rest: "Your shopper sees one page." }
}
