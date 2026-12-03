import { Schema } from 'effect';

/** A message held while the assistant responds: the trimmed text plus the
 * files attached when it was queued, so editing restores both. */
export const QueuedMessage = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  files: Schema.Array(Schema.File),
});
export type QueuedMessage = typeof QueuedMessage.Type;

/** Submitted and streaming are busy; error holds the queue; idle and ready can release it. */
export const Status = Schema.Literals(['idle', 'streaming', 'submitted', 'ready', 'error']);
export type Status = typeof Status.Type;
