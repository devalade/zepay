import type { QueuedMessage, Status } from './queued';

export const defaultAccept = 'image/png,image/jpeg,application/pdf';
/** What the consumer owns, as upstream's controlled props. */
export interface Options {
  readonly value: string;
  /** Present enables attachments (picker, drop, preview row). */
  readonly files?: readonly File[];
  readonly accept?: string;
  readonly maxFiles?: number;
  /** Submitted/streaming are busy. Error holds the queue; idle/ready can release it. */
  readonly status?: Status;
  readonly queue?: readonly QueuedMessage[];
  readonly history?: readonly string[];
  readonly suggestions?: readonly string[];
  readonly placeholderSuggestion?: string;
  readonly disabled?: boolean;
}
export const suggestionsOpen = (options: Options) =>
  (options.suggestions?.length ?? 0) > 0 && options.value === '';
export const supportsQueue = (options: Options) =>
  options.status !== undefined && options.queue !== undefined;
export const canSend = (options: Options) =>
  !options.disabled && (options.value.trim().length > 0 || (options.files?.length ?? 0) > 0);
export type ButtonMode = 'send' | 'queue' | 'stop';
export const isBusy = (status: Status | undefined): boolean =>
  status === 'streaming' || status === 'submitted';
export const buttonMode = (options: Options, hasStop: boolean): ButtonMode =>
  !isBusy(options.status)
    ? 'send'
    : canSend(options) && supportsQueue(options)
      ? 'queue'
      : hasStop
        ? 'stop'
        : 'send';
const matches = (accept: string) => {
  const tokens = accept
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean);
  return (file: File) =>
    tokens.length === 0 ||
    tokens.some(
      (token) =>
        token === '*/*' ||
        (token.endsWith('/*')
          ? file.type.startsWith(token.slice(0, -1))
          : token.startsWith('.')
            ? file.name.toLowerCase().endsWith(token.toLowerCase())
            : file.type === token),
    );
};
const fingerprint = (file: File) => `${file.name}-${file.size}-${file.lastModified}`;
/** Accepted, de-duplicated (name, size and date), capped at maxFiles. */
export function addFiles(options: Options, incoming: readonly File[]): readonly File[] | undefined {
  if (!options.files) return undefined;
  const accepts = matches(options.accept ?? defaultAccept);
  const seen = new Set(options.files.map(fingerprint));
  const accepted = incoming.filter((file) => {
    if (!accepts(file) || seen.has(fingerprint(file))) return false;
    seen.add(fingerprint(file));
    return true;
  });
  if (accepted.length === 0) return undefined;
  const next = [...options.files, ...accepted];
  return options.maxFiles === undefined ? next : next.slice(0, options.maxFiles);
}
