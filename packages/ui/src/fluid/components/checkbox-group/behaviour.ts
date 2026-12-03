import { mountHover } from '../../fluid-hover/engine';
import { mountListFocus } from '../list-focus';
import { mountSelections } from '../selection-backgrounds/runtime';
import { shapeRadius } from '../shape';

/** Fluid's hover and selection backgrounds, focus ring and arrow keys over
 * the group's own rows, not those of a group nested inside it. */
export function mountCheckboxGroup(root: HTMLElement): () => void {
  const rows = () =>
    [...root.querySelectorAll<HTMLElement>('[data-slot=checkbox-row]')].filter(
      (row) => row.closest('[data-slot=checkbox-group]') === root,
    );
  const hover = mountHover(root, {
    itemSelector: '[data-slot=checkbox-row]',
    ownsItem: (row) => row.closest('[data-slot=checkbox-group]') === root,
    nearest: false,
    axis: 'y',
    radius: () => `${shapeRadius(root.dataset.radius, 8, 20, 1)}px`,
  });
  const selections = mountSelections(root, rows);
  const disposeFocus = mountListFocus(root, rows);
  const key = (event: KeyboardEvent) => {
    const available = rows().filter((row) => !row.matches(':disabled'));
    const index = available.indexOf(event.target as HTMLElement);
    if (index < 0) return;
    let next: number;
    if (event.key === 'ArrowDown') next = (index + 1) % available.length;
    else if (event.key === 'ArrowUp') next = (index - 1 + available.length) % available.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = available.length - 1;
    else return;
    event.preventDefault();
    available[next]?.focus();
  };
  root.addEventListener('keydown', key);
  return () => {
    hover.dispose();
    selections();
    disposeFocus();
    root.removeEventListener('keydown', key);
  };
}
