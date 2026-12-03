import { Component, Mount } from '@effect/ui';
import type { Html } from '@effect/ui/html';
import { Effect, Schema, Stream } from 'effect';
import { path, svg } from '../svg';
import { thumbnailPreview, type Host } from './behaviour';
import {
  attachmentIdentity,
  attachmentName,
  attachmentType,
  type Attachment,
} from './types';
import {
  thumbnailClass,
  loadingClass,
  spinnerClass,
  fallbackClass,
} from './classes';

export { loadPdfjs, renderPdfFirstPage, setPdfWorkerSrc } from './pdf';
export type { Attachment, RemoteFile } from './types';

/** Draws the image or PDF preview. The file rides in the args: a local File
 * can't be an attribute, so the mount hands it to the runtime directly. */
export const ThumbnailPreview = Mount.make(
  'ThumbnailPreview',
  { args: { file: Schema.Any } },
  (root: HTMLElement, _args, changes) =>
    Effect.gen(function* () {
      const host = root as Host;
      const preview = yield* Effect.acquireRelease(
        Effect.sync(() => thumbnailPreview(host)),
        (preview) => Effect.sync(preview.dispose),
      );
      yield* Stream.runForEach(changes, ({ file }) =>
        Effect.sync(() => {
          host.ffThumbnailFile = file as Attachment;
          preview.sync();
        }),
      );
      return yield* Effect.never;
    }).pipe(Effect.as(Component.noop)),
);

export interface FileThumbnailProps {
  readonly className?: string;
  readonly file: Attachment;
  readonly size: number;
  readonly radius?: number;
  readonly shape?: 'rounded' | 'pill' | 'sharp';
}

export function FileThumbnail<Msg>(h: Html.H<Msg>, props: FileThumbnailProps) {
  const type = attachmentType(props.file);
  const kind =
    type === 'image' || type.startsWith('image/')
      ? 'image'
      : !('url' in props.file) && type === 'application/pdf'
        ? 'pdf'
        : 'file';
  const glyph = String(Math.max(16, props.size * 0.35));
  return h.div
    .class(thumbnailClass(props.shape, props.className))
    .attrs({
      'data-file': attachmentIdentity(props.file),
      'data-kind': kind,
      'data-size': String(props.size),
      'data-shape': props.shape ?? 'rounded',
    })
    .style({
      width: `${props.size}px`,
      height: `${props.size}px`,
      ...(props.radius === undefined ? {} : { borderRadius: `${props.radius}px` }),
    })
    .onMount(ThumbnailPreview({ file: props.file }))
    .children(
      h.div.attr('data-thumbnail-preview', ''),
      h.div
        .class(loadingClass)
        .attr('data-thumbnail-loading', '')
        .attr('hidden', kind === 'file' ? '' : undefined)
        .children(
          h.div.class(spinnerClass).attrs({ 'aria-label': 'Loading preview', role: 'status' }),
        ),
      h.div
        .class(fallbackClass)
        .attr('data-thumbnail-fallback', '')
        .attr('hidden', kind !== 'file' ? '' : undefined)
        .attrs({ role: 'img', 'aria-label': attachmentName(props.file) })
        .children(
          svg<Msg>()
            .attrs({
              width: glyph,
              height: glyph,
              viewBox: '0 0 24 24',
              fill: 'none',
              stroke: 'currentColor',
              'stroke-width': '1.5',
              'stroke-linecap': 'round',
              'stroke-linejoin': 'round',
              'aria-hidden': 'true',
            })
            .children(
              path<Msg>().attr('d', 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z'),
              path<Msg>().attr('d', 'M14 3v5h5'),
            ),
        ),
    );
}
