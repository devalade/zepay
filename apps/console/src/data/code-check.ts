import type { ZepayFailure } from "@zepay/sdk/effect"
import { createContext } from "react"

/** Asks for the code sent to the seller's email. False when they close it instead. */
export type AskForCode = () => Promise<boolean>

export const CodeCheck = createContext<AskForCode>(() => Promise.resolve(false))

export const needsCode = (failure: ZepayFailure): boolean =>
  failure._tag === "ApiError" && failure.type === "ConfirmationRequired"
