import type { Effect } from "effect"
import { run, statement } from "../db/d1.ts"

const keptMs = 2 * 24 * 60 * 60 * 1000

/** Emails, phone numbers and addresses are kept only while a limit can still count them. */
export const sweepFraudCounts = (env: Env, scheduledTime: number): Effect.Effect<void> => {
  const before = new Date(scheduledTime - keptMs).toISOString()
  return run("fraud.sweep", () =>
    env.DB.batch([
      statement(env.DB, "DELETE FROM card_tries WHERE created_at < ?", before),
      statement(env.DB, "DELETE FROM fraud_velocity WHERE window_start < ?", before),
      statement(env.DB, "DELETE FROM auth_rate_limits WHERE window_start < ?", before)
    ])
  )
}
