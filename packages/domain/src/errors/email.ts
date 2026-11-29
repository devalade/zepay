import { Schema } from "effect"

/**
 * The mail service refused a message (bad sender domain, quota, outage). The
 * provider's own wording stays in the server log; a merchant only learns that
 * the email did not go out and may retry.
 */
export class EmailUnavailable extends Schema.TaggedError<EmailUnavailable>()("EmailUnavailable", {}) {}

export const EmailError = Schema.Union([EmailUnavailable])

export type EmailError = typeof EmailError.Type
