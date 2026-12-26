import type { ComponentType } from "react"
import { Rehearsal } from "./Rehearsal.tsx"
import { Routing } from "./Routing.tsx"

/** The page's living parts. Each is drawn into the page at build time, and the browser takes it over by its ID. */
export const parts = {
  rehearsal: Rehearsal,
  routing: Routing
} as const satisfies Record<string, ComponentType>

export type PartId = keyof typeof parts
