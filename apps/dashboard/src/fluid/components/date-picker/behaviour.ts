import { timeHover } from './classes';
import { animate, type AnimationPlaybackControls } from 'motion';
import { Option } from 'effect';
import { mountHover } from '../../fluid-hover/engine';
import { mountPopupShieldFor } from '../popup/shield';
import * as Edit from './time-field-state';

/** What the picker's field reports: the first mount, the clear button's
 * wanted state, the auto-close beat after a pick, the viewport width, an
 * external open, the clock, the row layout, the time mode, and the typed
 * date's focus. */
export type FieldEvent =
  | { readonly _tag: 'Ready' }
  | { readonly _tag: 'ClearObserved'; readonly show: boolean }
  | { readonly _tag: 'Acknowledged'; readonly generation: number }
  | { readonly _tag: 'Viewport'; readonly width: number }
  | { readonly _tag: 'SyncOpen'; readonly open: boolean }
  | { readonly _tag: 'Clock'; readonly minutes: number }
  | { readonly _tag: 'RowsChanged'; readonly twoRows: boolean }
  | { readonly _tag: 'TimeModeChanged'; readonly mode: 'none' | 'time' | 'range' }
  | { readonly _tag: 'DateTextBlurred' }
  | { readonly _tag: 'DateTextFocused' };

export function mountField(root: HTMLElement, send: (event: FieldEvent) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined,
    lastAck = '',
    lastExternal = '',
    lastMode = '',
    rowWidth = 0,
    lastRows = '',
    lastClear = '';
  const hover = mountHover(root, {
    itemSelector: '[data-datepicker-segment]',
    ownsItem: (node) => node.closest('[data-slot="date-picker"]') === root,
    axis: 'xy',
    nearest: false,
    keyboardNavigation: false,
    radius: () =>
      root.dataset.radius === 'sharp'
        ? '1px'
        : root.dataset.radius === 'pill'
          ? root.dataset.variant === 'outline'
            ? '17px'
            : '20px'
          : root.dataset.variant === 'outline'
            ? '5px'
            : '8px',
  });
  const measureRows = () => {
    const timed = root.dataset.timeKind !== undefined && root.dataset.timeKind !== 'none',
      parent = root.parentElement;
    if (!timed || !parent) {
      if (root.dataset.twoRows === 'true') send({ _tag: 'RowsChanged', twoRows: false });
      rowWidth = 0;
      return;
    }
    if (root.dataset.twoRows !== 'true')
      rowWidth = root.scrollWidth + root.offsetWidth - root.clientWidth;
    const style = getComputedStyle(parent),
      room =
        parent.clientWidth -
        (parseFloat(style.paddingLeft) || 0) -
        (parseFloat(style.paddingRight) || 0),
      twoRows = rowWidth > room + 0.5;
    if (String(twoRows) !== root.dataset.twoRows && String(twoRows) !== lastRows) {
      lastRows = String(twoRows);
      send({ _tag: 'RowsChanged', twoRows });
    } else if (String(twoRows) === root.dataset.twoRows) lastRows = '';
  };
  const sync = () => {
    const generation = root.dataset.ackGeneration ?? '',
      pending = root.dataset.ackPending === 'true',
      ack = pending ? generation : '';
    if (ack !== lastAck) {
      clearTimeout(timer);
      lastAck = ack;
      if (pending)
        timer = setTimeout(
          () => send({ _tag: 'Acknowledged', generation: Number(generation) }),
          200,
        );
    }
    const mode = root.dataset.timeKind ?? 'none';
    if (mode !== lastMode) {
      lastMode = mode;
      rowWidth = 0;
      send({
        _tag: 'TimeModeChanged',
        mode: mode === 'time' ? 'time' : mode === 'range' ? 'range' : 'none',
      });
    }
    measureRows();
    const show = root.dataset.clearWanted ?? 'false';
    if (show !== lastClear) {
      lastClear = show;
      send({ _tag: 'ClearObserved', show: show === 'true' });
    }
    const external = root.dataset.externalOpen ?? '';
    if (external !== lastExternal) {
      lastExternal = external;
      if (external) send({ _tag: 'SyncOpen', open: external === 'true' });
    }
  };
  const clock = () => {
    const now = new Date();
    send({ _tag: 'Clock', minutes: now.getHours() * 60 + now.getMinutes() });
  };
  const resized = () => {
    send({ _tag: 'Viewport', width: window.innerWidth });
    measureRows();
  };
  const focusout = (event: FocusEvent) => {
    if (
      !(event.target instanceof HTMLInputElement) ||
      !event.target.matches('[data-slot="date-picker-text"]')
    )
      return;
    const panel = root.ownerDocument.getElementById(
      event.target.getAttribute('aria-controls') ?? '',
    );
    if (event.relatedTarget instanceof Node && panel?.contains(event.relatedTarget)) return;
    send({ _tag: 'DateTextBlurred' });
  };
  const focusin = (event: FocusEvent) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || !input.matches('[data-slot="date-picker-text"]'))
      return;
    const panelId = input.id.replace(/-button$/, '-panel');
    if (
      event.relatedTarget instanceof Element &&
      event.relatedTarget.closest('[data-slot="date-picker-popup"]')?.id === panelId
    )
      return;
    input.select();
    send({ _tag: 'DateTextFocused' });
  };
  root.addEventListener('focusin', focusin);
  root.addEventListener('focusout', focusout);
  const observer = new MutationObserver(sync);
  observer.observe(root, {
    attributes: true,
    attributeFilter: [
      'data-ack-generation',
      'data-ack-pending',
      'data-external-open',
      'data-time-kind',
      'data-two-rows',
      'data-size',
      'data-clear-wanted',
    ],
  });
  const sizing = new ResizeObserver(measureRows);
  sizing.observe(root);
  if (root.parentElement) sizing.observe(root.parentElement);
  sync();
  send({ _tag: 'Ready' });
  resized();
  clock();
  root.addEventListener('focus', clock, true);
  window.addEventListener('resize', resized);
  return () => {
    root.removeEventListener('focusin', focusin);
    root.removeEventListener('focusout', focusout);
    clearTimeout(timer);
    observer.disconnect();
    sizing.disconnect();
    root.removeEventListener('focus', clock, true);
    hover.dispose();
    window.removeEventListener('resize', resized);
  };
}

/** The date panel's shield, its available height and the presets' hover,
 * on the panel's content. */
export function mountDatePanel(content: HTMLElement): () => void {
  const panel = content.closest<HTMLElement>('[data-slot="date-picker-popup"]');
  if (!panel) return () => {};
  const disposeShield = mountPopupShieldFor(panel);
  const size = () => {
    const available = panel.style.maxHeight || '560px';
    if (panel.style.getPropertyValue('--popup-available-height') !== available)
      panel.style.setProperty('--popup-available-height', available);
  };
  const sizing = new MutationObserver(size);
  sizing.observe(panel, { attributes: true, attributeFilter: ['style'] });
  size();
  const presets = content.querySelector<HTMLElement>('[data-slot="date-picker-presets"]');
  const hover = presets
    ? mountHover(presets, {
        itemSelector: 'button',
        axis: 'xy',
        nearest: false,
        keyboardNavigation: false,
        radius: () => (panel.dataset.radius === 'sharp' ? '1px' : '8px'),
      })
    : undefined;
  return () => {
    disposeShield();
    sizing.disconnect();
    hover?.dispose();
  };
}

/** The actual button remains in Foldkit's tree through its exit, preserving
 * its layout and focus until the model acknowledges the matching generation. */
export function mountClearButton(
  element: HTMLElement,
  exited: (generation: number) => void,
): () => void {
  let previous = '',
    motion: AnimationPlaybackControls | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  if (element.dataset.clearState === 'hidden') element.style.opacity = '0';
  const sync = () => {
    const state = element.dataset.clearState ?? 'initial',
      generation = Number(element.dataset.clearGeneration),
      key = `${state}:${generation}`;
    if (key === previous) return;
    const initial = previous === '' || previous.startsWith('initial:');
    previous = key;
    const opacity =
      initial && state === 'visible' && generation > 0
        ? 0
        : parseFloat(getComputedStyle(element).opacity) || 0;
    motion?.stop();
    clearTimeout(timer);
    if (state === 'initial' || (initial && state === 'visible' && generation === 0)) {
      element.style.opacity = '1';
      return;
    }
    if (state === 'hidden') {
      element.style.opacity = '0';
      return;
    }
    const leaving = state === 'leaving';
    let done = false;
    const complete = () => {
      if (done) return;
      done = true;
      if (leaving && previous === key) exited(generation);
    };
    motion = animate(
      element,
      { opacity: [opacity, leaving ? 0 : 1] },
      leaving
        ? { duration: 0.06, onComplete: complete }
        : { type: 'spring', duration: 0.08, bounce: 0 },
    );
    if (leaving) timer = setTimeout(complete, 160);
  };
  const observer = new MutationObserver(sync);
  observer.observe(element, {
    attributes: true,
    attributeFilter: ['data-clear-state', 'data-clear-generation'],
  });
  sync();
  return () => {
    observer.disconnect();
    motion?.stop();
    clearTimeout(timer);
  };
}

/** The time input selects its text on focus, takes clicks on its padding,
 * reports leaving (and whether focus went into the slot list), and keeps
 * Escape from closing a dialog around it while it is editing. */
export function mountTimeInput(
  element: HTMLElement,
  listId: string,
  blurred: (insideList: boolean) => void,
): () => void {
  const input = element.querySelector('input');
  if (!input) return () => {};
  const selected = () => input.select();
  const click = (event: MouseEvent) => {
    if (event.target !== input) input.focus();
  };
  const blur = (event: FocusEvent) => {
    if (event.target === input)
      blurred(
        event.relatedTarget instanceof Node &&
          !!document.getElementById(listId)?.contains(event.relatedTarget),
      );
  };
  const key = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && element.dataset.editing === 'true') event.stopPropagation();
  };
  input.addEventListener('focus', selected);
  element.addEventListener('click', click);
  element.addEventListener('focusout', blur);
  element.addEventListener('keydown', key);
  return () => {
    input.removeEventListener('focus', selected);
    element.removeEventListener('click', click);
    element.removeEventListener('focusout', blur);
    element.removeEventListener('keydown', key);
  };
}

/** One list session owns its highlight, retrying scroll request and outside
 * listeners. The editable input remains the focus owner throughout. */
export function mountTimeList(
  list: HTMLElement,
  anchorId: string,
  send: (message: Edit.Message) => void,
): () => void {
  const popup = list.closest<HTMLElement>('[data-slot="time-popup"]'),
    viewport = list.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
  if (!popup || !viewport) return () => {};
  const disposeShield = mountPopupShieldFor(popup);
  const reduce = matchMedia('(prefers-reduced-motion:reduce)'),
    layer = document.createElement('div');
  layer.dataset.slot = 'time-hover';
  layer.className = timeHover;
  layer.setAttribute('aria-hidden', 'true');
  layer.hidden = true;
  layer.style.opacity = '0';
  list.prepend(layer);
  let travel: AnimationPlaybackControls | undefined,
    fade: AnimationPlaybackControls | undefined,
    lastPick: number | null | undefined,
    frame = 0,
    lastScroll = '',
    tries = 0,
    visible = false;
  const open = () => popup.dataset.open === 'true';
  const rows = () => [...list.querySelectorAll<HTMLElement>('[role="option"]')];
  const paint = () => {
    const index = Number(list.dataset.activeIndex),
      row = list.dataset.activeIndex !== '' ? rows()[index] : undefined;
    travel?.stop();
    fade?.stop();
    if (!row || !open()) {
      visible = false;
      fade = animate(
        layer,
        { opacity: 0 },
        {
          duration: 0.06,
          onComplete: () => {
            if (!visible) layer.hidden = true;
          },
        },
      );
      return;
    }
    const geometry = {
      x: row.offsetLeft,
      y: row.offsetTop,
      width: row.offsetWidth,
      height: row.offsetHeight,
    };
    if (layer.hidden || reduce.matches) {
      Object.assign(layer.style, {
        transform: `translate(${geometry.x}px,${geometry.y}px)`,
        width: `${geometry.width}px`,
        height: `${geometry.height}px`,
      });
      layer.hidden = false;
    } else travel = animate(layer, geometry, { type: 'spring', duration: 0.08, bounce: 0 });
    visible = true;
    fade = animate(layer, { opacity: 1 }, { duration: 0.08 });
  };
  const scroll = () => {
    frame = 0;
    if (!open()) return;
    const center = list.dataset.scrollCenter === 'true',
      items = rows(),
      active = Number(list.dataset.activeIndex),
      target = Number(list.dataset.openTarget),
      selected = items.find((row) => row.getAttribute('aria-selected') === 'true');
    const row = center
      ? (selected ??
        (list.dataset.openTarget !== '' ? items[target] : undefined) ??
        (list.dataset.activeIndex !== '' ? items[active] : undefined))
      : list.dataset.activeIndex !== ''
        ? items[active]
        : undefined;
    if (!row || viewport.clientHeight === 0) {
      if (++tries <= 30) frame = requestAnimationFrame(scroll);
      return;
    }
    const top = row.offsetTop,
      bottom = top + row.offsetHeight;
    if (center) viewport.scrollTop = top - viewport.clientHeight / 2 + row.offsetHeight / 2;
    else if (top < viewport.scrollTop) viewport.scrollTop = top - 4;
    else if (bottom > viewport.scrollTop + viewport.clientHeight)
      viewport.scrollTop = bottom - viewport.clientHeight + 4;
  };
  const sync = () => {
    paint();
    const generation = list.dataset.scrollGeneration ?? '';
    if (generation !== lastScroll) {
      lastScroll = generation;
      cancelAnimationFrame(frame);
      tries = 0;
      frame = requestAnimationFrame(scroll);
    }
  };
  const hover = mountHover(list, {
    itemSelector: '[role="option"]',
    renderHighlight: false,
    axis: 'y',
    nearest: true,
    keyboardNavigation: false,
    enabled: open,
    onPick: (index) => {
      if (index !== lastPick) {
        lastPick = index;
        send(Edit.make.Hovered(index === null ? Option.none() : Option.some(index)));
      }
    },
  });
  const down = (event: MouseEvent) => event.preventDefault();
  const gap = (event: MouseEvent) => {
    if (
      event.target instanceof Element &&
      !event.target.closest('[role="option"]') &&
      hover.active !== null &&
      open()
    )
      send(Edit.make.Picked(hover.active));
  };
  const outside = (event: Event) => {
    if (!open() || !(event.target instanceof Node)) return;
    const anchor = document.getElementById(anchorId);
    if (!popup.contains(event.target) && !anchor?.contains(event.target)) send(Edit.make.Closed());
  };
  const cap = () => {
    const available = parseFloat(popup.style.maxHeight) || 240,
      value = `${Math.min(240, available)}px`;
    if (popup.style.getPropertyValue('--popup-available-height') !== value)
      popup.style.setProperty('--popup-available-height', value);
  };
  const popupObserver = new MutationObserver(() => {
    cap();
    sync();
  });
  popupObserver.observe(popup, { attributes: true, attributeFilter: ['style', 'data-open'] });
  cap();
  const observer = new MutationObserver(sync);
  observer.observe(list, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [
      'data-active-index',
      'data-scroll-generation',
      'data-scroll-center',
      'aria-selected',
    ],
  });
  const resize = new ResizeObserver(paint);
  resize.observe(viewport);
  resize.observe(list);
  list.addEventListener('mousedown', down);
  list.addEventListener('click', gap);
  document.addEventListener('pointerdown', outside, true);
  document.addEventListener('focusin', outside, true);
  reduce.addEventListener('change', paint);
  sync();
  return () => {
    observer.disconnect();
    disposeShield();
    popupObserver.disconnect();
    resize.disconnect();
    hover.dispose();
    travel?.stop();
    fade?.stop();
    cancelAnimationFrame(frame);
    layer.remove();
    list.removeEventListener('mousedown', down);
    list.removeEventListener('click', gap);
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('focusin', outside, true);
    reduce.removeEventListener('change', paint);
  };
}
