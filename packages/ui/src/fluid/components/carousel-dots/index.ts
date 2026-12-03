import { Mount } from '@effect/ui';
import type { Html } from '@effect/ui/html';
import { Effect, Queue, Stream } from 'effect';
import { mountCarouselDots } from './behaviour';
import { rootClass, dotClasses, trackStyle, fillStyle } from './classes';

export interface Autoplay {
  readonly duration?: number;
  readonly paused?: boolean;
  readonly loop?: boolean;
}
export type ChangeSource = 'manual' | 'autoplay';
export interface CarouselDotsProps<Msg> {
  readonly className?: string;
  readonly count: number;
  readonly value: number;
  readonly onValueChange: (value: number, source: ChangeSource) => Msg;
  readonly autoplay?: boolean | Autoplay;
  /** An externally controlled clock, clamped to [0,1], takes precedence. */
  readonly progress?: number;
  readonly getLabel?: (index: number) => string;
  readonly label?: string;
  /** Sharp squares dots, fills and hover highlights; other shapes keep them round. */
  readonly radius?: 'rounded' | 'pill' | 'sharp';
}

/** Reports each slide the autoplay clock advances to. */
export const DotsClock = Mount.makeStream('DotsClock', { args: {} }, (root: HTMLElement) =>
  Stream.callback<number>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => mountCarouselDots(root, (value) => Queue.offerUnsafe(queue, value))),
      (cleanup) => Effect.sync(cleanup),
    ),
  ),
);

export function CarouselDots<Msg>(h: Html.H<Msg>, props: CarouselDotsProps<Msg>) {
  const classes = dotClasses(props.radius);
  const playback = typeof props.autoplay === 'object' ? props.autoplay : {};
  const count = Number.isFinite(props.count) ? Math.max(0, Math.floor(props.count)) : 0;
  return h.div
    .class(rootClass(props.className))
    .attrs({
      role: 'group',
      'aria-label': props.label ?? 'Slides',
      'data-radius': props.radius ?? 'rounded',
      'data-count': String(count),
      'data-value': String(props.value),
      'data-autoplay': String(!!props.autoplay),
      'data-duration': String(playback.duration ?? 3000),
      'data-paused': String(!!playback.paused),
      'data-loop': String(playback.loop !== false),
      'data-progress': props.progress === undefined ? '' : String(props.progress),
    })
    .onMount(DotsClock({}).pipe(Mount.map((value) => props.onValueChange(value, 'autoplay'))))
    .children(
      Array.from({ length: count }, (_, index) =>
        h.button
          .key(String(index))
          .class(classes.button)
          .attrs({
            type: 'button',
            'aria-label': props.getLabel?.(index) ?? `Go to slide ${index + 1}`,
            'aria-current': index === props.value ? 'true' : undefined,
          })
          .on('click', props.onValueChange(index, 'manual'))
          .children(
            h.span
              .class(classes.track)
              .style(trackStyle(index === props.value))
              .attr('aria-hidden', 'true')
              .children(
                index === props.value
                  ? h.span
                      .class(classes.fill)
                      .attr('aria-hidden', 'true')
                      .style(fillStyle(props.progress ?? (props.autoplay ? 0 : 1)))
                  : null,
              ),
          ),
      ),
    );
}
