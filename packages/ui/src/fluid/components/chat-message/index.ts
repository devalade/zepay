import type { Scope } from 'effect';
import { Component, Mount, type View } from '@effect/ui';
import type { Html } from '@effect/ui/html';
import { Effect, Schema } from 'effect';
import { FileThumbnail, type Attachment } from '../file-thumbnail';
import { mountChatMessage } from './behaviour';
import * as style from './classes';

export type { Attachment as ChatMessageFile } from '../file-thumbnail';

export interface ChatMessageProps<Msg> {
  readonly className?: string;
  readonly key?: string;
  readonly from: 'user' | 'assistant';
  /** Local Files or remote { url, mediaType, filename? } parts. */
  readonly files?: readonly Attachment[];
  readonly thumbnailSize?: number;
  readonly time?: View.Content<Msg> | string;
  readonly actions?: View.Children<Msg, never>;
  readonly children?: View.Children<Msg, Scope.Scope>;
  readonly size?: 'default' | 'compact';
  readonly radius?: 'rounded' | 'pill' | 'sharp';
  /** Use false for existing transcript entries; newly added entries enter. */
  readonly animateEntrance?: boolean;
}

/** The entrance, then position-only FLIP as the transcript grows. */
export const ChatMessageMotion = Mount.make(
  'ChatMessageMotion',
  { args: { entrance: Schema.Boolean } },
  (root: HTMLElement, { entrance }) =>
    Effect.acquireRelease(
      Effect.sync(() => mountChatMessage(root, entrance)),
      (cleanup) => Effect.sync(cleanup),
    ).pipe(Effect.andThen(Effect.never), Effect.as(Component.noop)),
);

const fileKey = (file: Attachment, index: number) =>
  'url' in file
    ? `${file.url}-${index}`
    : `${file.name}-${file.size}-${file.lastModified}-${index}`;

export function ChatMessage<Msg>(h: Html.H<Msg>, props: ChatMessageProps<Msg>) {
  const showTime = props.from === 'user' && props.time !== undefined && props.time !== null;
  const body = props.children?.filter((child) => child !== null && child !== '');
  const root = h.div
    .attr('data-slot', 'chat-message')
    .class(style.root(props))
    .style({ transformOrigin: props.from === 'user' ? 'bottom right' : 'bottom left' })
    .attrs({
      'data-from': props.from,
      'data-size': props.size ?? 'default',
      'data-radius': props.radius ?? 'rounded',
    });
  return (props.key ? root.key(props.key) : root)
    .onMount(ChatMessageMotion({ entrance: props.animateEntrance !== false }))
    .children(
      props.files?.length
        ? h.div
            .key('files')
            .attr('data-slot', 'chat-files')
            .class(style.files(props))
            .children(
              props.files.map((file, index) =>
                FileThumbnail(h, {
                  file,
                  size: props.thumbnailSize ?? 64,
                  shape: props.radius,
                }).key(fileKey(file, index)),
              ),
            )
        : null,
      body?.length
        ? h.div
            .key('bubble')
            .attr('data-slot', 'chat-bubble')
            .class(style.bubble(props))
            .children(body)
        : null,
      showTime || props.actions !== undefined
        ? h.div
            .key('meta')
            .attr('data-slot', 'chat-meta')
            .class(style.meta(props))
            .children(
              showTime
                ? h.span
                    .key('time')
                    .attr('data-slot', 'chat-time')
                    .class(style.time)
                    .children(props.time ?? null)
                : null,
              props.actions !== undefined
                ? h.span
                    .key('actions')
                    .attr('data-slot', 'chat-actions')
                    .class(style.actions)
                    .children(props.actions)
                : null,
            )
        : null,
    );
}
