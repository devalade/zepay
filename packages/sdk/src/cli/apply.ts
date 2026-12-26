import type { Connection } from "../http.ts"
import type { Fields } from "../fields.ts"
import type { Result } from "../result.ts"
import type { Step, WantedPrice } from "./plan.ts"

const idOf = (fields: Fields): string => fields.text("id")

const make = (connection: Connection, path: ReadonlyArray<string>, body: Parameters<Connection["send"]>[0]["body"]): Promise<Result<string>> =>
  connection.send({ method: "POST", path, body, repeatable: false }, {}, idOf)

const change = (connection: Connection, path: ReadonlyArray<string>, body: Parameters<Connection["send"]>[0]["body"]): Promise<Result<string>> =>
  connection.send({ method: "PATCH", path, body, repeatable: true }, {}, idOf)

const makePrice = (connection: Connection, productId: string, { key, every, amounts }: WantedPrice): Promise<Result<string>> =>
  make(connection, ["products", productId, "prices"], {
    key,
    type: every === undefined ? "one_time" : "recurring",
    interval: every,
    currencyPrices: amounts.map(({ amount, currency }) => ({ amount: String(amount), currency }))
  })

/** Does one step. What a stopped push already did is found by the next one, so a push can always be run again. */
export const applyStep = async (connection: Connection, step: Step): Promise<Result<string>> => {
  switch (step._tag) {
    case "connect":
      return make(connection, ["connector_accounts"], { id: step.id, connector: step.provider.kind, credentials: step.keys })
    case "keys":
      return change(connection, ["connector_accounts", step.id], {
        credentials: Object.keys(step.keys).length === 0 ? undefined : step.keys,
        status: step.turnOn ? "enabled" : undefined
      })
    case "routing":
      return connection.send(
        { method: "PUT", path: ["routing"], body: { optimize: step.optimize, maxAttempts: step.maxAttempts }, repeatable: true },
        {},
        () => step.optimize
      )
    case "make_product": {
      const made = await make(connection, ["products"], { key: step.key, name: step.name, description: step.description })
      if (!made.ok) {
        return made
      }
      for (const price of step.prices) {
        const priced = await makePrice(connection, made.value, price)
        if (!priced.ok) {
          return priced
        }
      }
      return made
    }
    case "change_product":
      return change(connection, ["products", step.id], {
        name: step.name,
        description: step.description,
        active: step.turnOn ? true : undefined
      })
    case "price":
      return makePrice(connection, step.productId, step.price)
    case "end_price":
      return change(connection, ["prices", step.price.id], { active: false })
    case "end_product":
      return change(connection, ["products", step.product.id], { active: false })
  }
}
