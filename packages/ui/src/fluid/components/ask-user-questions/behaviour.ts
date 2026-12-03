import { shapeRadius } from '../shape';
import { animate, type AnimationPlaybackControls } from 'motion';
import { mountHover, type HoverEngine } from '../../fluid-hover/engine';
import { bindKeyboard, type FlowEvent } from './keyboard';
export type { FlowEvent } from './keyboard';

/** The flow's DOM half: the morphing height, the fluid-hover spotlight over
 * the rows, autosizing fields, and the keyboard (1–9 picks, arrows move,
 * ⌘↵ submits). With several flows on a page, keys go to the focused one,
 * else the last mounted. */
export function mountAskUserQuestions(
  element: HTMLElement,
  send: (event: FlowEvent) => void,
): () => void {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let hover: HoverEngine | undefined,
    previousStep = '',
    animation: AnimationPlaybackControls | undefined;
  let first = true,
    restoreKeyboardFocus = false;
  const rows = () => [...element.querySelectorAll<HTMLElement>('[data-auq-option]')];
  const fieldSize = () => {
    for (const field of element.querySelectorAll<HTMLTextAreaElement>('textarea')) {
      field.style.height = '0px';
      field.style.height = `${field.scrollHeight}px`;
    }
    hover?.measure();
  };
  const measure = () => {
    const region = element.querySelector<HTMLElement>('[data-auq-morph]');
    const body = element.querySelector<HTMLElement>('[data-auq-body]');
    if (!region || !body) return;
    const height = body.offsetHeight;
    const from = region.offsetHeight;
    animation?.stop();
    if (first || reduced.matches || from === height) region.style.height = `${height}px`;
    else
      animation = animate(from, height, {
        type: 'spring',
        duration: 0.4,
        bounce: 0,
        onUpdate: (n) => {
          region.style.height = `${n}px`;
        },
      });
    first = false;
  };
  const sync = () => {
    if (previousStep !== element.dataset.auqStep) {
      previousStep = element.dataset.auqStep ?? '';
      hover?.dispose();
      const options = element.querySelector<HTMLElement>('[data-slot=question-options]');
      hover = options
        ? mountHover(options, {
            itemSelector: '[data-auq-option],[data-slot=question-other]',
            nearest: true,
            axis: 'y',
            followLayout: true,
            radius: () => `${shapeRadius(element.dataset.radius, 8, 20, 1)}px`,
          })
        : undefined;
      element
        .querySelector<HTMLTextAreaElement>('[data-auq-field=free]')
        ?.focus({ preventScroll: true });
      if (restoreKeyboardFocus) rows()[0]?.focus({ preventScroll: true });
      restoreKeyboardFocus = false;
    }
    fieldSize();
    measure();
  };
  const unbindKeyboard = bindKeyboard(element, {
    send,
    activeIndex: () => hover?.active ?? null,
    markFocusRestore: () => {
      if (element.querySelector('[data-slot=question-options]')?.contains(document.activeElement))
        restoreKeyboardFocus = true;
    },
  });
  const observer = new MutationObserver(sync);
  const pointerdown = (event: PointerEvent) => {
    element.dataset.auqPointer = 'true';
    const row =
      event.target instanceof Element
        ? event.target.closest<HTMLElement>('[data-auq-option]')
        : null;
    row?.focus({ preventScroll: true });
  };
  observer.observe(element, {
    attributes: true,
    attributeFilter: ['data-auq-step'],
    childList: true,
    subtree: true,
  });
  const resize = new ResizeObserver(measure);
  const body = element.querySelector('[data-auq-body]');
  if (body) resize.observe(body);
  element.addEventListener('input', fieldSize);
  element.addEventListener('pointerdown', pointerdown);
  sync();
  return () => {
    unbindKeyboard();
    observer.disconnect();
    resize.disconnect();
    hover?.dispose();
    animation?.stop();
    element.removeEventListener('input', fieldSize);
    element.removeEventListener('pointerdown', pointerdown);
  };
}
