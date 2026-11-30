import { Schema } from "effect"
import { ReconciliationMismatchId as ReconciliationMismatchIdSchema } from "../ids.ts"

export class ReconciliationMismatchNotFound extends Schema.TaggedError<ReconciliationMismatchNotFound>()(
  "ReconciliationMismatchNotFound",
  { mismatchId: ReconciliationMismatchIdSchema }
) {}

export const ReconciliationError = Schema.Union([ReconciliationMismatchNotFound])

export type ReconciliationError = typeof ReconciliationError.Type
