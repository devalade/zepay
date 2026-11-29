import { DateTime, Effect } from "effect"
import type { Timestamp } from "@zepay/domain"

export const now: Effect.Effect<Timestamp> = DateTime.now

export const nowIso: Effect.Effect<string> = Effect.map(now, DateTime.formatIso)
