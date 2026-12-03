import { animate, type AnimationPlaybackControls } from 'motion';
import { mountHover } from '../../fluid-hover/engine';
import { spring } from '../motion';

/** Native chip paint only; Input, Dropdown and DatePicker own editing,
 * focus, keyboard navigation and dismissal through their public primitives. */
export function mountFilterVisuals(element: Element): () => void {
  if (!(element instanceof HTMLElement)) return () => {};
  const content = element.querySelector<HTMLElement>('[data-slot=data-table-filter-content]');
  if (!content) return () => {};
  const radius = () => {
    const shape = element.closest<HTMLElement>('[data-radius]')?.dataset.radius;
    return shape === 'sharp' ? '0px' : shape === 'pill' ? '17px' : '5px';
  };
  const hover = mountHover(element, {
    itemSelector: '[data-slot=data-table-filter-segment]',
    ownsItem: (item) => item.closest('[data-slot=data-table-filter]') === element,
    axis: 'x',
    nearest: false,
    keyboardNavigation: false,
    radius,
  });
  let animation: AnimationPlaybackControls | undefined;
  let width: number | undefined;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const resize = new ResizeObserver(() => {
    const next = content.offsetWidth + 6;
    if (next === width) return;
    animation?.stop();
    if (width === undefined || reduced.matches) element.style.width = `${next}px`;
    else animation = animate(element, { width: next }, spring.moderate);
    width = next;
  });
  const typing = () =>
    element.toggleAttribute(
      'data-typing',
      element.ownerDocument.activeElement instanceof HTMLInputElement &&
        element.contains(element.ownerDocument.activeElement),
    );
  element.addEventListener('focusin', typing);
  element.addEventListener('focusout', typing);
  resize.observe(content);
  return () => {
    animation?.stop();
    resize.disconnect();
    hover.dispose();
    element.removeEventListener('focusin', typing);
    element.removeEventListener('focusout', typing);
  };
}
